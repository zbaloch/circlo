import { ImportScreen } from '@/components/import-screen';
import { IMPORT_SOURCE_INFO } from '@/lib/import-sources';

/** Settings → Import from Instagram (owner 2026-12-04, v1.4). */
export default function ImportInstagram() {
  return <ImportScreen info={IMPORT_SOURCE_INFO.instagram} />;
}
