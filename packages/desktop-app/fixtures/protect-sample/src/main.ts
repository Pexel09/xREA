import { calculateFinalPrice } from './features/payment/pricing';

const app = document.getElementById('app');
if (app !== null) {
  app.textContent = String(calculateFinalPrice(100, 2));
}
