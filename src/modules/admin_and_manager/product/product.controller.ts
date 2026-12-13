import { multerConfig } from '@/configs/multer.config';
import { Role } from '@/decorators/Role.decorators';
import { Designation } from '@/entites/user.entity';
import { AuthGaurd } from '@/guards/AuthGaurd';
import { RoleGaurd } from '@/guards/RoleGaurd';
import { deleteFile } from '@/utils/file.util';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  CreateProductDto,
  GetAllProductDto,
  UpdateProductDto,
} from './product.dto';
import { ProductService } from './product.service';

@ApiTags('Product')
@UseGuards(AuthGaurd, RoleGaurd)
@Role(Designation.STORE_MANAGER, Designation.ADMIN)
@Controller('product')
export class ProductController {
  constructor(private readonly productService: ProductService) {}

  @Post('/create')
  @UseInterceptors(FileInterceptor('image', multerConfig))
  @ApiConsumes('multipart/form-data')
  async create(
    @Body() payload: CreateProductDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    try {
      if (file) {
        payload.image = file.filename;
      }
      return await this.productService.createProduct(payload);
    } catch (error) {
      void deleteFile(file?.filename);
      throw error;
    }
  }

  @Get('/all')
  async getAll(@Query() payload: GetAllProductDto) {
    return this.productService.getAllProducts(payload);
  }

  @Get('/single/:id')
  async getSingle(@Param('id', ParseIntPipe) id: number) {
    return this.productService.getSingleProduct(id);
  }

  @Put('/update/:id')
  @UseInterceptors(FileInterceptor('image', multerConfig))
  @ApiConsumes('multipart/form-data')
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() payload: UpdateProductDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    try {
      if (file) {
        payload.image = file.filename;
      }
      return await this.productService.updateProduct(id, payload);
    } catch (error) {
      void deleteFile(file?.filename);
      throw error;
    }
  }

  @Delete('/delete/:id')
  async delete(@Param('id', ParseIntPipe) id: number) {
    return this.productService.deleteProduct(id);
  }

  @Put('/restore/:id')
  async restore(@Param('id', ParseIntPipe) id: number) {
    return this.productService.restoreProduct(id);
  }

  @Get('/trash')
  async getTrash() {
    return this.productService.getTrashProducts();
  }
}
