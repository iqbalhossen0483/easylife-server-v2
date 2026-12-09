import { BadRequestException } from '@nestjs/common';
import { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { randomUUID } from 'crypto';
import { diskStorage } from 'multer';
import { join } from 'path';

const uploadDir = join(process.cwd(), 'public');

/**
 * The stored extension is derived from the (validated) mimetype, never from the
 * client-supplied filename, so an upload can't be served back as .html/.js.
 */
const ALLOWED_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
};

export const multerConfig: MulterOptions = {
  storage: diskStorage({
    destination: uploadDir,
    filename: (_req, file, callback) => {
      const ext = ALLOWED_MIME_EXT[file.mimetype] ?? '';
      callback(null, `${randomUUID()}${ext}`);
    },
  }),
  fileFilter: (_req, file, callback) => {
    if (ALLOWED_MIME_EXT[file.mimetype]) {
      callback(null, true);
    } else {
      callback(
        new BadRequestException('Only JPG, JPEG, PNG files are allowed'),
        false,
      );
    }
  },
  limits: {
    fileSize: 1024 * 1024 * 2, // 2MB
  },
};

export const multiFileMulterConfig: MulterOptions = {
  ...multerConfig,
  limits: {
    fileSize: 1024 * 1024 * 5, // 5MB
    files: 10,
  },
};
