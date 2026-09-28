import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

import { IntegrationRestClientService } from 'src/engine/core-modules/integrations/services/integration-rest-client.service';
import { LeadsIngestionService } from 'src/engine/core-modules/integrations/services/leads-ingestion.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

describe('LeadsIngestionService', () => {
  let service: LeadsIngestionService;
  let restClient: { createRecord: jest.Mock };

  beforeEach(async () => {
    restClient = { createRecord: jest.fn().mockResolvedValue({ id: 'rec-1' }) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeadsIngestionService,
        {
          provide: TwentyConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'LEADS_TARGET_OBJECT' ? 'people' : undefined,
            ),
          },
        },
        { provide: IntegrationRestClientService, useValue: restClient },
      ],
    }).compile();

    service = module.get(LeadsIngestionService);
  });

  it('should ignore submissions that trip the honeypot', async () => {
    const result = await service.createLead({
      email: 'spam@bot.com',
      _honeypot: 'i-am-a-bot',
    });

    expect(result).toEqual({ id: '', status: 'ignored' });
    expect(restClient.createRecord).not.toHaveBeenCalled();
  });

  it('should reject submissions without an email or a name', async () => {
    await expect(service.createLead({ phone: '+420123' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('should map a lead to a Person payload and forward it', async () => {
    const result = await service.createLead({
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
      phone: '+420123456789',
      jobTitle: 'CTO',
      city: 'Prague',
      additionalFields: { leadSource: 'pricing-page' },
    });

    expect(result).toEqual({ id: 'rec-1', status: 'created' });
    expect(restClient.createRecord).toHaveBeenCalledWith('people', {
      leadSource: 'pricing-page',
      name: { firstName: 'Jane', lastName: 'Doe' },
      emails: { primaryEmail: 'jane@example.com' },
      phones: { primaryPhoneNumber: '+420123456789' },
      jobTitle: 'CTO',
      city: 'Prague',
    });
  });

  it('should split a full name fallback into first and last name', async () => {
    await service.createLead({ name: 'John Michael Smith' });

    expect(restClient.createRecord).toHaveBeenCalledWith('people', {
      name: { firstName: 'John', lastName: 'Michael Smith' },
    });
  });
});
