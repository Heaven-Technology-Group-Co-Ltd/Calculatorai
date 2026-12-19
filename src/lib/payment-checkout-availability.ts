/** New checkout stays closed unless the server owner explicitly enables it. */
export function newCheckoutEnabled(): boolean {
  return process.env.CALCULATORAI_NEW_CHECKOUT_ENABLED === "true";
}
