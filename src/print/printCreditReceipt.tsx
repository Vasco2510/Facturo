import type { CreditPayment } from '../domain/credit';
import type { Settings } from '../domain/settings';
import { creditReceiptModel } from '../domain/ticket';
import { printElement } from './printElement';
import { Ticket } from './Ticket';

/** Imprime el comprobante de un abono de fiado en el rollo de 80 mm. */
export function printCreditReceipt(p: CreditPayment, customer: { name?: string }, balanceAfterCents: number, settings: Settings) {
  printElement(<Ticket t={creditReceiptModel(p, customer, balanceAfterCents, settings)} />);
}
