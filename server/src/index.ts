import { env } from './env.js';
import { creeazaAplicatia } from './app.js';

const app = creeazaAplicatia();

app.listen(env.port, () => {
  console.log(`[andaxi-mini-crm] API pornit pe http://localhost:${env.port}`);
});
