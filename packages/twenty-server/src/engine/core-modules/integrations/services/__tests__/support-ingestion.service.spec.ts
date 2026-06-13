import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

import { IntegrationRestClientService } from 'src/engine/core-modules/integrations/services/integration-rest-client.service';
import { SupportIngestionService } from 'src/engine/core-modules/integrations/services/support-ingestion.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

describe('SupportIngestionService', () => {
  let service: SupportIngestionService;
  let restClient: { createRecord: jest.Mock };

  beforeEach(async () => {
    restClient = {
      createRecord: jest.fn().mockResolvedValue({ id: 'note-1' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupportIngestionService,
        {
          provide: TwentyConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'SUPPORT_TARGET_OBJECT' ? 'notes' : undefined,
            ),
          },
        },
        { provide: IntegrationRestClientService, useValue: restClient },
      ],
    }).compile();

    service = module.get(SupportIngestionService);
  });

  it('should reject records without a subject or a message', async () => {
    await expect(
      service.createSupportRecord({ status: 'open' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should map a support record to a Note payload and forward it', async () => {
    const result = await service.createSupportRecord({
      subject: 'Refund request',
      message: 'Customer asked for a refund',
      additionalFields: { ticketStatus: 'resolved' },
    });

    expect(result).toEqual({ id: 'note-1', status: 'created' });
    expect(restClient.createRecord).toHaveBeenCalledWith('notes', {
      ticketStatus: 'resolved',
      title: 'Refund request',
      bodyV2: { markdown: 'Customer asked for a refund' },
    });
  });
});
