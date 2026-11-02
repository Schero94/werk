import type {ComponentProps} from 'react';

import {SettingsSelect} from '@/components/settings-select';

export type {SettingsOption as ChipOption} from '@/components/settings-select';

/** Compact picker for toolbars like the composer: the app's picker in its ghost variant, opening to the left. */
export function ChipSelect(props: ComponentProps<typeof SettingsSelect>) {
  return <SettingsSelect variant="ghost" align="start" small {...props} />;
}
