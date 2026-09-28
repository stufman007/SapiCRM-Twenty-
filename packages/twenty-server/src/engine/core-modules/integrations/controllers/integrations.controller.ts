import { createHash, timingSafeEqual } from 'crypto';

import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Options,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { type Request, type Response } from 'express';

import { type CreateLeadInput } from 'src/engine/core-modules/integrations/dtos/create-lead.input';
import { type CreateSupportRecordInput } from 'src/engine/core-modules/integrations/dtos/create-support-record.input';
import { LeadsIngestionService } from 'src/engine/core-modules/integrations/services/leads-ingestion.service';
import { SupportIngestionService } from 'src/engine/core-modules/integrations/services/support-ingestion.service';
import { ThrottlerService } from 'src/engine/core-modules/throttler/throttler.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { PublicEndpointGuard } from 'src/engine/guards/public-endpoint.guard';

// Public ingestion gateway. Authentication is token-based (not Twenty JWT), so
// the endpoints are marked public and validate their own tokens. See README.md
@Controller('integrations')
@UseGuards(PublicEndpointGuard, NoPermissionGuard)
export class IntegrationsController {
  constructor(
    private readonly twentyConfigService: TwentyConfigService,
    private readonly throttlerService: ThrottlerService,
    private readonly leadsIngestionService: LeadsIngestionService,
    private readonly supportIngestionService: SupportIngestionService,
  ) {}

  @Options('leads')
  @HttpCode(HttpStatus.NO_CONTENT)
  leadsPreflight(@Req() request: Request, @Res() response: Response) {
    this.applyLeadsCors(request, response);
    response.status(HttpStatus.NO_CONTENT).send();
  }

  @Post('leads')
  async createLead(
    @Req() request: Request,
    @Res() response: Response,
    @Body() body: CreateLeadInput,
  ) {
    this.assertEnabled();
    this.applyLeadsCors(request, response);

    const token =
      (request.headers['x-integration-token'] as string | undefined) ??
      body?.token;

    this.assertToken(
      token,
      this.twentyConfigService.get('LEADS_CAPTURE_TOKEN'),
    );
    await this.throttleByClient(request, 'leads');

    const result = await this.leadsIngestionService.createLead(body ?? {});

    response
      .status(result.status === 'created' ? HttpStatus.CREATED : HttpStatus.OK)
      .send(result);
  }

  @Post('support')
  @HttpCode(HttpStatus.CREATED)
  async createSupportRecord(
    @Req() request: Request,
    @Headers('x-integration-token') headerToken: string | undefined,
    @Headers('authorization') authorization: string | undefined,
    @Body() body: CreateSupportRecordInput,
  ) {
    this.assertEnabled();

    const token =
      headerToken ??
      (isNonEmptyString(authorization)
        ? authorization.replace(/^Bearer\s+/i, '')
        : undefined);

    this.assertToken(
      token,
      this.twentyConfigService.get('SUPPORT_INGEST_TOKEN'),
    );
    await this.throttleByClient(request, 'support');

    return this.supportIngestionService.createSupportRecord(body ?? {});
  }

  private assertEnabled() {
    if (!this.twentyConfigService.get('INTEGRATIONS_API_ENABLED')) {
      throw new NotFoundException();
    }
  }

  private assertToken(
    provided: string | undefined,
    expected: string | undefined,
  ) {
    if (!isNonEmptyString(expected)) {
      throw new UnauthorizedException(
        'Integration token is not configured on the server',
      );
    }

    if (!isNonEmptyString(provided) || !this.safeEqual(provided, expected)) {
      throw new UnauthorizedException('Invalid or missing integration token');
    }
  }

  // Constant-time comparison on fixed-length hashes to avoid leaking length.
  private safeEqual(a: string, b: string): boolean {
    const hashedA = createHash('sha256').update(a).digest();
    const hashedB = createHash('sha256').update(b).digest();

    return timingSafeEqual(hashedA, hashedB);
  }

  private async throttleByClient(request: Request, scope: string) {
    const clientKey =
      (request.headers['x-forwarded-for'] as string | undefined)
        ?.split(',')[0]
        ?.trim() ??
      request.ip ??
      'unknown';

    try {
      await this.throttlerService.tokenBucketThrottleOrThrow(
        `integrations:${scope}:${clientKey}`,
        1,
        this.twentyConfigService.get('INTEGRATIONS_RATE_LIMIT'),
        this.twentyConfigService.get('INTEGRATIONS_RATE_TTL'),
      );
    } catch {
      throw new HttpException(
        'Rate limit reached, please retry later',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private applyLeadsCors(request: Request, response: Response) {
    const allowed = this.twentyConfigService.get('LEADS_ALLOWED_ORIGINS');
    const origin = request.headers.origin;

    if (allowed === '*') {
      response.setHeader('Access-Control-Allow-Origin', '*');
    } else if (isNonEmptyString(origin)) {
      const allowList = allowed.split(',').map((entry) => entry.trim());

      if (allowList.includes(origin)) {
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Vary', 'Origin');
      } else {
        throw new ForbiddenException('Origin not allowed');
      }
    }

    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, x-integration-token',
    );
    response.setHeader('Access-Control-Max-Age', '86400');
  }
}
