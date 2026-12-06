import { certificateUploaded } from '@/shared/events/certificate-uploaded.events';
import { CertificateUploadedListener } from './certificate-uploaded.listener';

describe('CertificateUploadedListener', () => {
  it('resumes the schedules of the company that got the certificate', async () => {
    const schedules = {
      resumeAfterCertificate: jest.fn().mockResolvedValue(2),
    };
    const listener = new CertificateUploadedListener(schedules as never);
    await listener.handle(certificateUploaded('tenant-1', 'company-1', 'live'));
    expect(schedules.resumeAfterCertificate).toHaveBeenCalledWith(
      'company-1',
      'tenant-1',
      'live',
    );
  });
});
