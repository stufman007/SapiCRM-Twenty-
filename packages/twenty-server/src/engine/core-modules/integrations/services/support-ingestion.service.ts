import { BadRequestException, Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { isDefined } from 'twenty-shared/utils';

import { type CreateSupportRecordInput } from 'src/engine/core-modules/integrations/dtos/create-support-record.input';
import { IntegrationRestClientService } from 'src/engine/core-modules/integrations/services/integration-rest-client.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

@Injectable()
export class SupportIngestionService {
  constructor(
    private readonly twentyConfigService: TwentyConfigService,
    private readonly restClient: IntegrationRestClientService,
  ) {}

  async createSupportRecord(
    input: CreateSupportRecordInput,
  ): Promise<{ id: string; status: 'created' }> {
    if (!isNonEmptyString(input.subject) && !isNonEmptyString(input.message)) {
      throw new BadRequestException(
        'A support record requires at least a subject or a message',
      );
    }

    const targetObject = this.twentyConfigService.get('SUPPORT_TARGET_OBJECT');

    const record: Record<string, unknown> = {
      ...(isDefined(input.additionalFields) ? input.additionalFields : {}),
    };

    // Default mapping targets the standard Note object.
    if (isNonEmptyString(input.subject)) {
      record.title = input.subject;
    }

    if (isNonEmptyString(input.message)) {
      record.bodyV2 = { markdown: input.message };
    }

    const { id } = await this.restClient.createRecord(targetObject, record);

    return { id, status: 'created' };
  }
}
