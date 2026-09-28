import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

// Thin client that forwards mapped records to the internal Twenty REST API
// using a server-side API key. Reusing the REST API (instead of the internal
// ORM query runners) keeps record creation on the same validated, permissioned
// path the public API already uses.
@Injectable()
export class IntegrationRestClientService {
  private readonly logger = new Logger(IntegrationRestClientService.name);

  constructor(private readonly twentyConfigService: TwentyConfigService) {}

  async createRecord(
    objectPath: string,
    record: Record<string, unknown>,
  ): Promise<{ id: string }> {
    const apiKey = this.twentyConfigService.get('INTEGRATIONS_TWENTY_API_KEY');

    if (!isDefined(apiKey) || apiKey === '') {
      throw new ServiceUnavailableException(
        'Integrations gateway is misconfigured (missing INTEGRATIONS_TWENTY_API_KEY)',
      );
    }

    const baseUrl = this.twentyConfigService
      .get('INTEGRATIONS_INTERNAL_API_URL')
      .replace(/\/$/, '');
    const url = `${baseUrl}/rest/${objectPath.replace(/^\//, '')}`;

    let response: Response;

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(record),
      });
    } catch (error) {
      this.logger.error(`Failed to reach internal REST API at ${url}`, error);
      throw new ServiceUnavailableException(
        'Failed to reach the internal Twenty REST API',
      );
    }

    const responseBody = (await response.json().catch(() => ({}))) as {
      data?: Record<string, unknown>;
      messages?: string[];
      error?: string;
    };

    if (!response.ok) {
      this.logger.warn(
        `Internal REST API returned ${response.status} for ${objectPath}: ${JSON.stringify(
          responseBody,
        )}`,
      );

      const message =
        responseBody.messages?.join(', ') ??
        responseBody.error ??
        `Record creation failed (${response.status})`;

      if (response.status === 401) {
        throw new UnauthorizedException(
          'The configured Twenty API key is invalid or expired',
        );
      }

      throw new UnprocessableEntityException(message);
    }

    // The core REST API wraps results as { data: { createObject: {...} } }.
    const createdRecord = this.extractCreatedRecord(responseBody.data);

    return { id: createdRecord?.id ?? '' };
  }

  private extractCreatedRecord(
    data: Record<string, unknown> | undefined,
  ): { id: string } | undefined {
    if (!isDefined(data)) {
      return undefined;
    }

    const firstKey = Object.keys(data)[0];

    return firstKey
      ? (data[firstKey] as { id: string } | undefined)
      : undefined;
  }
}
