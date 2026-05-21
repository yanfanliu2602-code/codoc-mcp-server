// 必须最先 import 这个文件，确保 .env.local 在所有其他模块加载前就位
import { config } from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// 优先级：.env.local（开发期）→ .env（兜底）
config({ path: join(__dirname, '..', '.env.local'), override: true });
config({ path: join(__dirname, '..', '.env') });
