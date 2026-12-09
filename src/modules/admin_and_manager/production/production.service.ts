import { TenantDatabaseService } from '@/database/tenant-datasource.manager';
import { ProductEntity, ProductType } from '@/entites/product.entity';
import {
  ProductionEntity,
  ProductionProductEntity,
} from '@/entites/production.entity';
import { UserEntity } from '@/entites/user.entity';
import { ReportUpdateService } from '@/services/report-update.service';
import { API_Meta } from '@/types/common';
import { clampLimit } from '@/utils/file.util';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FindOptionsWhere, In } from 'typeorm';
import { CreateProductionDto, GetAllProductionDto } from './production.dto';

@Injectable()
export class ProductionService {
  constructor(
    private readonly tenantDbService: TenantDatabaseService,
    private readonly reportService: ReportUpdateService,
  ) {}

  async createProduction(payload: CreateProductionDto, currentUserId: number) {
    const componentIds = payload.components.map((c) => c.product_id);
    if (new Set(componentIds).size !== componentIds.length) {
      throw new BadRequestException('A component is listed more than once');
    }
    if (componentIds.includes(payload.product_id)) {
      throw new BadRequestException(
        'The produced product cannot be one of its own components',
      );
    }

    const qr = await this.tenantDbService.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      const prodRepo = qr.manager.getRepository(ProductionEntity);
      const productRepo = qr.manager.getRepository(ProductEntity);

      // Lock every product involved, in id order (avoids deadlocks between
      // concurrent productions), so stock checks and updates can't interleave.
      const locked = await productRepo.find({
        where: { id: In([payload.product_id, ...componentIds]) },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const byId = new Map(locked.map((p) => [p.id, p]));

      const mainProduct = byId.get(payload.product_id);
      if (!mainProduct) throw new NotFoundException('Main product not found');
      if (mainProduct.type !== ProductType.MAIN_PRODUCT) {
        throw new BadRequestException('Only a main product can be produced');
      }

      const components = payload.components.map((c) => {
        const product = byId.get(c.product_id);
        if (!product) {
          throw new NotFoundException(`Component #${c.product_id} not found`);
        }
        if (product.type !== ProductType.RAW_MATERIAL) {
          throw new BadRequestException(
            `Component "${product.name}" is not a raw material`,
          );
        }
        if (Number(product.current_stock) < Number(c.qty)) {
          throw new BadRequestException(
            `Insufficient stock for "${product.name}"`,
          );
        }
        const pp = new ProductionProductEntity();
        pp.product_id = product.id;
        pp.product_name = product.name; // from the DB, not the client
        pp.qty = c.qty;
        return pp;
      });

      const production = prodRepo.create({
        product_id: mainProduct.id,
        product_name: mainProduct.name,
        production: payload.production,
        production_by: { id: currentUserId } as UserEntity,
        components,
      });
      await prodRepo.save(production);

      // Main product: stock in. Components: stock out.
      await productRepo.increment(
        { id: mainProduct.id },
        'current_stock',
        payload.production,
      );
      for (const comp of components) {
        await productRepo.decrement(
          { id: comp.product_id },
          'current_stock',
          comp.qty,
        );
      }

      // Stock reports keep previous + purchased - sold = remaining, so the
      // produced quantity is recorded as an inflow on the main product and the
      // consumed quantity as an outflow on each raw material.
      await this.reportService.updateStockReport(
        mainProduct.id,
        0,
        payload.production,
        Number(mainProduct.current_stock) + Number(payload.production),
        qr.manager,
      );
      for (const comp of components) {
        const before = Number(byId.get(comp.product_id)!.current_stock);
        await this.reportService.updateStockReport(
          comp.product_id,
          comp.qty,
          0,
          before - Number(comp.qty),
          qr.manager,
        );
      }

      await qr.commitTransaction();

      return {
        success: true,
        message: 'Production recorded successfully',
        data: production,
      };
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }
  }

  async getAllProductions({
    page = 1,
    limit = 10,
    product_id,
  }: GetAllProductionDto) {
    limit = clampLimit(limit);
    const skip = (page - 1) * limit;
    const productionRepo =
      await this.tenantDbService.getRepository(ProductionEntity);

    const query: FindOptionsWhere<ProductionEntity> = {};
    if (product_id) query.product_id = product_id;

    const [productions, total] = await productionRepo.findAndCount({
      where: query,
      relations: { production_by: true, components: true },
      select: {
        production_by: { id: true, name: true },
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
      message: 'Productions fetched successfully',
      data: productions,
      meta,
    };
  }
}
