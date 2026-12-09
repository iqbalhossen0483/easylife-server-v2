import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { ProductEntity } from '@/entites/product.entity';
import {
  PurchaseCollectionEntity,
  PurchaseEntity,
  PurchaseProductEntity,
} from '@/entites/purchase.entity';
import { SupplierEntity } from '@/entites/supplier.entity';
import { UserEntity } from '@/entites/user.entity';
import { ReportUpdateService } from '@/services/report-update.service';
import { API_Meta } from '@/types/common';
import { clampLimit } from '@/utils/file.util';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FindOptionsWhere, MoreThan } from 'typeorm';
import {
  CreatePurchaseDto,
  GetAllPurchaseDto,
  PaySupplierDto,
} from './purchase.dto';

@Injectable()
export class PurchaseService {
  constructor(
    private readonly tenantDbService: TenantDatabaseService,
    private readonly reportService: ReportUpdateService,
  ) {}

  async createPurchase(
    payload: CreatePurchaseDto,
    fileNames: string[],
    currentUserId: number,
  ) {
    const supplierRepo =
      await this.tenantDbService.getRepository(SupplierEntity);

    const supplier = await supplierRepo.findOne({
      where: { id: payload.supplier_id },
    });
    if (!supplier) throw new NotFoundException('Supplier not found');

    const paymentAmount = payload.payment ?? 0;
    const dueAmount = payload.total_amount - paymentAmount;

    // validate payment amount
    if (paymentAmount > payload.total_amount) {
      throw new BadRequestException(
        'Payment amount cannot be greater than total amount',
      );
    }

    const productRepo = await this.tenantDbService.getRepository(ProductEntity);

    const purchaseProducts = payload.products.map(async (p) => {
      // validate product listed in our database
      const product = await productRepo.findOne({
        where: { id: p.product_id },
      });
      if (!product) {
        throw new NotFoundException(`Product with #${p.product_id} not found`);
      }

      // validate product price * qty = total (tolerance: float math, e.g.
      // 1.1 * 3 = 3.3000000000000003)
      if (Math.abs(p.price * p.qty - p.total) > 0.01) {
        throw new BadRequestException(
          'Product price * qty does not match total',
        );
      }

      const pp = new PurchaseProductEntity();
      pp.product = product;
      pp.qty = p.qty;
      pp.price = p.price;
      pp.total = p.total;
      return pp;
    });
    const products = await Promise.all(purchaseProducts);

    // validate total product price matches total amount
    const calculatedTotal = payload.products.reduce(
      (sum, p) => sum + Number(p.total),
      0,
    );
    if (Math.abs(calculatedTotal - payload.total_amount) > 0.01) {
      throw new BadRequestException(
        `Products total (${calculatedTotal}) does not match total amount (${payload.total_amount})`,
      );
    }

    const qr = await this.tenantDbService.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      const purchaseRepo = qr.manager.getRepository(PurchaseEntity);
      const productRepo = qr.manager.getRepository(ProductEntity);
      const supRepo = qr.manager.getRepository(SupplierEntity);

      // Check the payer's balance under lock, so concurrent purchases can't
      // both spend the same money.
      if (paymentAmount > 0) {
        const payer = await qr.manager.getRepository(UserEntity).findOne({
          where: { id: currentUserId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!payer) throw new NotFoundException('User not found');
        if (Number(payer.have_money) < paymentAmount) {
          throw new BadRequestException('You have insufficient balance');
        }
      }

      const purchase = purchaseRepo.create({
        supplier,
        purchased_by: { id: currentUserId } as UserEntity,
        total_amount: payload.total_amount,
        payment: paymentAmount,
        due: dueAmount,
        payment_info: payload.payment_info,
        files: fileNames.length > 0 ? fileNames : undefined,
      });
      await purchaseRepo.save(purchase);

      // Product lines are written in the same transaction, after validation,
      // so a failed purchase can't leave orphan rows behind.
      for (const pp of products) pp.purchase = purchase;
      await qr.manager.getRepository(PurchaseProductEntity).save(products);
      purchase.products = products;

      // Update supplier financials
      await supRepo.increment(
        { id: supplier.id },
        'total_purchased',
        payload.total_amount,
      );
      if (dueAmount > 0) {
        await supRepo.increment({ id: supplier.id }, 'due_amount', dueAmount);
      }

      // Update product stock
      for (const item of payload.products) {
        await productRepo.increment(
          { id: item.product_id },
          'current_stock',
          item.qty,
        );
        await productRepo.increment(
          { id: item.product_id },
          'purchased',
          item.qty,
        );
      }

      // Update user cash balance
      if (paymentAmount > 0) {
        const userRepo = qr.manager.getRepository(UserEntity);
        await userRepo.decrement(
          { id: currentUserId },
          'have_money',
          paymentAmount,
        );

        // Update supplier cash balance
        await supRepo.increment(
          { id: supplier.id },
          'give_amount',
          paymentAmount,
        );

        // update cash reports
        await this.reportService.updateCashReport(
          'payment',
          paymentAmount,
          qr.manager,
        );
      }

      // Update cash reports
      await this.reportService.updateCashReport(
        'purchase',
        payload.total_amount,
        qr.manager,
      );

      // Update stock reports per product
      for (const item of payload.products) {
        const product = await qr.manager
          .getRepository(ProductEntity)
          .findOne({ where: { id: item.product_id } });
        if (product) {
          await this.reportService.updateStockReport(
            item.product_id,
            0,
            item.qty,
            Number(product.current_stock),
            qr.manager,
          );
        }
      }

      await qr.commitTransaction();

      return {
        success: true,
        message: 'Purchase recorded successfully',
        data: purchase,
      };
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }
  }

  async getAllPurchases({
    page = 1,
    limit = 10,
    supplier_id,
    has_due,
  }: GetAllPurchaseDto) {
    limit = clampLimit(limit);
    const skip = (page - 1) * limit;
    const purchaseRepo =
      await this.tenantDbService.getRepository(PurchaseEntity);

    const query: FindOptionsWhere<PurchaseEntity> = {};
    if (supplier_id) query.supplier = { id: supplier_id };
    if (has_due) query.due = MoreThan(0);

    const [purchases, total] = await purchaseRepo.findAndCount({
      where: query,
      relations: { supplier: true, purchased_by: true },
      select: {
        supplier: { id: true, name: true, phone: true },
        purchased_by: { id: true, name: true },
      },
      order: { created_at: 'DESC' },
      take: limit,
      skip,
    });

    const meta: API_Meta = {
      total,
      limit,
      currentPage: page,
      totalPages: Math.ceil(total / limit),
    };

    return {
      success: true,
      message: 'Purchases fetched successfully',
      data: purchases,
      meta,
    };
  }

  async paySupplier(
    purchaseId: number,
    payload: PaySupplierDto,
    currentUserId: number,
  ) {
    if (payload.amount <= 0) {
      throw new BadRequestException('Amount must be greater than 0');
    }

    const qr = await this.tenantDbService.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      // Lock the purchase and the payer, then validate against current values:
      // two concurrent payments can't both pay the same due or spend the
      // same balance.
      const purchRepo = qr.manager.getRepository(PurchaseEntity);
      const locked = await purchRepo.findOne({
        where: { id: purchaseId },
        select: { id: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) throw new NotFoundException('Purchase not found');
      const purchase = await purchRepo.findOne({
        where: { id: purchaseId },
        // The supplier may have been soft-deleted; its due must still be payable.
        relations: { supplier: true },
        withDeleted: true,
      });
      if (!purchase || !purchase.supplier) {
        throw new NotFoundException('Purchase not found');
      }

      if (payload.amount > Number(purchase.due)) {
        throw new BadRequestException(
          `Payment amount cannot be greater than due amount (${purchase.due})`,
        );
      }

      const userRepo = qr.manager.getRepository(UserEntity);
      const user = await userRepo.findOne({
        where: { id: currentUserId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw new NotFoundException('User not found');
      if (Number(user.have_money) < payload.amount) {
        throw new BadRequestException('Insufficient balance');
      }

      // Create payment record
      const pcRepo = qr.manager.getRepository(PurchaseCollectionEntity);
      const collection = pcRepo.create({
        purchase,
        sender: { id: currentUserId } as UserEntity,
        amount: payload.amount,
        notes: payload.notes,
        file: payload.file,
      });
      await pcRepo.save(collection);

      // Update purchase
      purchase.payment = Number(purchase.payment) + payload.amount;
      purchase.due = Number(purchase.due) - payload.amount;
      await purchRepo.update(
        { id: purchase.id },
        { payment: purchase.payment, due: purchase.due },
      );

      // Update supplier
      const supRepo = qr.manager.getRepository(SupplierEntity);
      await supRepo.increment(
        { id: purchase.supplier.id },
        'give_amount',
        payload.amount,
      );
      await supRepo.decrement(
        { id: purchase.supplier.id },
        'due_amount',
        payload.amount,
      );

      // Update sender balance
      await userRepo.decrement(
        { id: currentUserId },
        'have_money',
        payload.amount,
      );

      // Update cash reports. Only the cash paid out: the purchase itself was
      // already added to 'purchase' in full when it was created.
      await this.reportService.updateCashReport(
        'payment',
        payload.amount,
        qr.manager,
      );

      await qr.commitTransaction();

      return {
        success: true,
        message: 'Supplier payment recorded successfully',
        data: { remaining_due: purchase.due },
      };
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }
  }

  async getSinglePurchase(id: number) {
    const purchaserepo =
      await this.tenantDbService.getRepository(PurchaseEntity);

    const purchase = await purchaserepo.findOne({
      where: { id },
      relations: {
        supplier: true,
        purchased_by: true,
        products: {
          product: true,
        },
        payments: true,
      },
      select: {
        supplier: { id: true, name: true, phone: true },
        purchased_by: { id: true, name: true },
        products: {
          id: true,
          price: true,
          purchase: true,
          qty: true,
          total: true,
          product: { id: true, name: true, price: true },
        },
      },
    });

    if (!purchase) throw new NotFoundException('Purchase not found');

    return {
      success: true,
      message: 'Purchase fetched successfully',
      data: purchase,
    };
  }
}
