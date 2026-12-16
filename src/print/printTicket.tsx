import type { Settings } from '../domain/settings';
import { ticketModel } from '../domain/ticket';
import type { Sale } from '../domain/types';
import { printElement } from './printElement';
import { Ticket } from './Ticket';

/** Imprime el ticket de una venta (rollo de 80 mm, regla @page del CSS general). */
export function printTicket(sale: Sale, settings: Settings) {
  printElement(<Ticket t={ticketModel(sale, settings)} />);
}
