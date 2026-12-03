const BILLING_URL = "https://business.facebook.com/latest/billing_hub/payment_methods/";

export type WhatsAppPaymentTipsCopy = {
  confirmPayment: string;
  confirmPaymentLink: string;
  confirmPaymentAccount: string;
};

/** Payment setup copy shared by template submit and the channels guide. */
export function WhatsAppPaymentTips({ copy }: { copy: WhatsAppPaymentTipsCopy }) {
  return (
    <>
      <p className="muted">{copy.confirmPayment}</p>
      <p className="muted">
        {copy.confirmPaymentLink}{" "}
        <a href={BILLING_URL} target="_blank" rel="noopener noreferrer">
          {BILLING_URL}
        </a>
      </p>
      <p className="muted">{copy.confirmPaymentAccount}</p>
    </>
  );
}