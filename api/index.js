import { handleRequest } from '../server/index.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default function handler(req, res) {
  return handleRequest(req, res);
}
