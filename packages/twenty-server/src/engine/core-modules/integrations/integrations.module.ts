import { Module } from '@nestjs/common';

import { IntegrationsController } from 'src/engine/core-modules/integrations/controllers/integrations.controller';
import { IntegrationRestClientService } from 'src/engine/core-modules/integrations/services/integration-rest-client.service';
import { LeadsIngestionService } from 'src/engine/core-modules/integrations/services/leads-ingestion.service';
import { SupportIngestionService } from 'src/engine/core-modules/integrations/services/support-ingestion.service';
import { ThrottlerModule } from 'src/engine/core-modules/throttler/throttler.module';

// Ingestion gateway for landing-page lead capture and support history sync.
// TwentyConfigService is provided globally by TwentyConfigModule.
@Module({
  imports: [ThrottlerModule],
  controllers: [IntegrationsController],
  providers: [
    IntegrationRestClientService,
    LeadsIngestionService,
    SupportIngestionService,
  ],
})
export class IntegrationsModule {}
