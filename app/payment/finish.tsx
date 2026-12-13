import { Redirect } from 'expo-router';

/**
 * Landing point for `sawitcare://payment/finish`.
 *
 * Midtrans sends the browser here when the payment page finishes (see
 * PAYMENT_FINISH_URL on the backend). The payments screen re-reads the real
 * status from the server, so this screen only needs to hand control back.
 */
export default function PaymentFinishScreen() {
  return <Redirect href="/payments" />;
}
