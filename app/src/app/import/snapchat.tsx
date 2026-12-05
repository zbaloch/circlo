import { ImportScreen } from '@/components/import-screen';
import { IMPORT_SOURCE_INFO } from '@/lib/import-sources';

/** Import → Snapchat (owner 2026-12-05, v1.4): saved Memories. */
export default function ImportSnapchat() {
  return <ImportScreen info={IMPORT_SOURCE_INFO.snapchat} />;
}
