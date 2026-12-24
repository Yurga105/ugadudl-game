import { createServer } from 'node:http';
import { createExpressApp } from './app';
import { attachGameServer } from './game-server';
import { TEST_GAME_OVERRIDES } from '../shared/game';

const port = Number.parseInt(process.env.PORT ?? '3000', 10);
const host = process.env.HOST ?? '0.0.0.0';
const isFastTestMode = process.env.NODE_ENV === 'test' && process.env.UGADUDL_FAST === '1';

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  console.error('Некорректный PORT. Укажите число от 1 до 65535.');
  process.exit(1);
}

const app = createExpressApp();
const httpServer = createServer(app);
const gameServer = attachGameServer(httpServer, {
  durations: isFastTestMode ? TEST_GAME_OVERRIDES : undefined,
});

httpServer.listen(port, host, () => {
  console.log(`УгаДудл доступен: http://localhost:${port}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Получен сигнал ${signal}. Останавливаю сервер...`);
  await gameServer.close();
  process.exit(0);
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
