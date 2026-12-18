import { BadRequestException, ConflictException, HttpException, HttpStatus, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

/** Refusals of the admin routes (`details.reason`). */
export const GAME_PACK_REASONS = {
  UNKNOWN_TYPE: 'GAME_PACK_UNKNOWN_TYPE',
  BAD_SOURCE: 'GAME_PACK_BAD_SOURCE',
  INVALID_UPLOAD: 'GAME_PACK_INVALID_UPLOAD',
  TOO_LARGE: 'GAME_PACK_TOO_LARGE',
  BUSY: 'GAME_PACK_BUSY',
  SOURCE_GONE: 'GAME_PACK_SOURCE_GONE',
  NOT_FOUND: 'GAME_PACK_NOT_FOUND',
  STORAGE_NOT_CONFIGURED: 'STORAGE_NOT_CONFIGURED',
} as const;

export const unknownType = (typeId: string) =>
  new BadRequestException({ message: `No game takes a pack of type "${typeId}".`, details: { reason: GAME_PACK_REASONS.UNKNOWN_TYPE } });
export const badSource = (code: string, detail: string) =>
  new BadRequestException({ message: `This address can't be used (${code}).`, details: { reason: GAME_PACK_REASONS.BAD_SOURCE, code, detail } });
export const invalidUpload = (message: string) => new BadRequestException({ message, details: { reason: GAME_PACK_REASONS.INVALID_UPLOAD } });
export const tooLarge = (maxBytes: number) =>
  new HttpException({ message: `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`, details: { reason: GAME_PACK_REASONS.TOO_LARGE } }, HttpStatus.PAYLOAD_TOO_LARGE);
export const busy = () =>
  new ConflictException({ message: 'This game pack is being built. Wait for the build to finish, then try again.', details: { reason: GAME_PACK_REASONS.BUSY } });
export const sourceGone = () =>
  new ConflictException({ message: 'The uploaded file is no longer kept. Upload it again to rebuild.', details: { reason: GAME_PACK_REASONS.SOURCE_GONE } });
export const notFound = () => new NotFoundException({ message: 'Game pack not found.', details: { reason: GAME_PACK_REASONS.NOT_FOUND } });
export const storageNotConfigured = () =>
  new ServiceUnavailableException({
    message: 'Object storage is not set up. Configure it on Administration → Storage first.',
    details: { reason: GAME_PACK_REASONS.STORAGE_NOT_CONFIGURED },
  });
