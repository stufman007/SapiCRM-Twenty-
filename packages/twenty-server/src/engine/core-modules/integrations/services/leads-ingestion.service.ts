import { BadRequestException, Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { isDefined } from 'twenty-shared/utils';

import { type CreateLeadInput } from 'src/engine/core-modules/integrations/dtos/create-lead.input';
import { IntegrationRestClientService } from 'src/engine/core-modules/integrations/services/integration-rest-client.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

@Injectable()
export class LeadsIngestionService {
  constructor(
    private readonly twentyConfigService: TwentyConfigService,
    private readonly restClient: IntegrationRestClientService,
  ) {}

  async createLead(
    input: CreateLeadInput,
  ): Promise<{ id: string; status: 'created' | 'ignored' }> {
    // Honeypot: bots fill hidden fields. Silently accept and drop.
    if (isNonEmptyString(input._honeypot)) {
      return { id: '', status: 'ignored' };
    }

    const { firstName, lastName } = this.resolveName(input);

    if (!isNonEmptyString(input.email) && !isNonEmptyString(firstName)) {
      throw new BadRequestException(
        'A lead requires at least an email or a name',
      );
    }

    const targetObject = this.twentyConfigService.get('LEADS_TARGET_OBJECT');

    const record: Record<string, unknown> = {
      ...(isDefined(input.additionalFields) ? input.additionalFields : {}),
    };

    if (isNonEmptyString(firstName) || isNonEmptyString(lastName)) {
      record.name = {
        firstName: firstName ?? '',
        lastName: lastName ?? '',
      };
    }

    if (isNonEmptyString(input.email)) {
      record.emails = { primaryEmail: input.email };
    }

    if (isNonEmptyString(input.phone)) {
      record.phones = {
        primaryPhoneNumber: input.phone,
        ...(isNonEmptyString(input.phoneCallingCode)
          ? { primaryPhoneCallingCode: input.phoneCallingCode }
          : {}),
      };
    }

    if (isNonEmptyString(input.jobTitle)) {
      record.jobTitle = input.jobTitle;
    }

    if (isNonEmptyString(input.city)) {
      record.city = input.city;
    }

    const { id } = await this.restClient.createRecord(targetObject, record);

    return { id, status: 'created' };
  }

  private resolveName(input: CreateLeadInput): {
    firstName?: string;
    lastName?: string;
  } {
    if (isNonEmptyString(input.firstName) || isNonEmptyString(input.lastName)) {
      return { firstName: input.firstName, lastName: input.lastName };
    }

    if (isNonEmptyString(input.name)) {
      const [firstName, ...rest] = input.name.trim().split(' ');

      return { firstName, lastName: rest.join(' ') || undefined };
    }

    return {};
  }
}
