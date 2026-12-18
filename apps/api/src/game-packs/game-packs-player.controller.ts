import { Controller, Get, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Auth } from '@marinoscar/platform-api/identity';

import { GamePacksService } from './game-packs.service';

/** The parts of Fastify's reply this route uses. */
interface PackReply {
  header(name: string, value: string): PackReply;
  send(payload: unknown): unknown;
}

/**
 * `/api/game-packs` (#162): the server's game packs, for every signed-in player's
 * devices, which download them to play offline (#164, #165). Both the web
 * session's access token and the Android app's device token (a personal access
 * token) work; a signed-out, deactivated or revoked caller gets 401.
 *
 * The file is streamed through this route, so there is no link to leak: each
 * download needs a current session, and nothing is served publicly or cached
 * (`Cache-Control: private, no-store`).
 */
@ApiTags('Game packs')
@Controller('game-packs')
export class GamePacksPlayerController {
  constructor(private readonly packs: GamePacksService) {}

  @Get()
  @Auth({ permissions: ['game_packs:use'] })
  @ApiOperation({ summary: 'The game packs this server offers', description: 'Each pack with a built file: id, typeId, title, version, sha256, sizeBytes.' })
  list() {
    return this.packs.playerList();
  }

  @Get(':id/download')
  @Auth({ permissions: ['game_packs:use'] })
  @ApiOperation({ summary: "Download a game pack's file", description: 'The pack .zip, streamed. Check it against the listed sha256. 404 when the pack has no built file.' })
  async download(@Param('id', ParseUUIDPipe) id: string, @Res() reply: PackReply): Promise<void> {
    const { pack, stream } = await this.packs.openDownload(id);
    reply
      .header('content-type', 'application/zip')
      .header('content-length', pack.sizeBytes)
      .header('cache-control', 'private, no-store')
      .header('etag', `"${pack.sha256}"`)
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${pack.typeId}-${pack.version}.zip"`);
    await reply.send(stream);
  }
}
