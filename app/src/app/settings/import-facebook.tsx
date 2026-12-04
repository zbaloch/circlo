import { ImportScreen } from '@/components/import-screen';
import { IMPORT_SOURCE_INFO } from '@/lib/import-sources';

/** Settings → Import from Facebook (owner 2026-12-05, v1.4). */
export default function ImportFacebook() {
  return <ImportScreen info={IMPORT_SOURCE_INFO.facebook} />;
}
