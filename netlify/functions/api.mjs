// Fonction Netlify : relais vers Genius, LRCLIB, NetEase et les pochettes (voir server/api.mjs).
import { handle } from '../../server/api.mjs';

export default async (request) => handle(request, process.env);

export const config = {
  path: '/api/*',
};
