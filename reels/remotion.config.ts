// إعدادات Remotion Studio (npm run studio). التصيير الفعلي يتم من scripts/make-reels.mjs.
import { Config } from '@remotion/cli/config';

Config.setPublicDir('.work/public');
Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
