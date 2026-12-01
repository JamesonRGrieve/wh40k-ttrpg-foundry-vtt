import { addons } from 'storybook/manager-api';
import { guideTheme } from './theme.ts';

addons.setConfig({ theme: guideTheme });
