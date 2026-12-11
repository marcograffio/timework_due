import { startServer } from './server/index.ts';

const isProd = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT) || 3000;

void startServer({
  port,
  mountViteDevMiddleware: !isProd,
});
