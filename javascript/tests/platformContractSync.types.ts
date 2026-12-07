import { OnaSDK, PvInsightAnalysisResponse } from '../src/types';

const sdk = new OnaSDK();
const flatResponse: PvInsightAnalysisResponse = {
  asset_id: 'INV-THK-01',
  llm_analysis: null,
  incident_dossier: {
    reference_type: 'peer',
    cumulative_deficit_kwh: 31,
    economic_exposure: { status: 'available', amount: 77.5, currency: 'ZAR' },
  },
};
const amount: number | null | undefined = flatResponse.incident_dossier?.economic_exposure.amount;
void amount;

async function checkStatus() {
  const status = await sdk.terminal.getPvInsightStatus({ job_id: 'pvjob-fixture' });
  if (status.status === 'failed') {
    const message: string = status.error;
    return message;
  }
}
void checkStatus;
