import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// loaded here, since --env-file in watch mode watches the whole repository and restarts on every log line written into it
const file = resolve(__dirname, '../../../.env');
if (existsSync(file)) process.loadEnvFile(file);
