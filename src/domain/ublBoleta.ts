import { amountInWords, type Boleta } from './boleta';
import { IGV_RATE } from './money';
import type { Cents, DocType } from './types';

/**
 * XML UBL 2.1 de la boleta (bloque 251, fase 1), como lo pide SUNAT para el comprobante electrónico 03. Puro y sin
 * paquetes: arma el texto; la firma (XMLDSig dentro de `ext:ExtensionContent`), el zip y el envío al servicio beta
 * van en el servidor (fases 2 y 3), nunca en el navegador.
 *
 * Supuestos a confirmar con el beta de SUNAT (para eso es): cliente sin documento = tipo «-» (catálogo 06, «varios»)
 * y número «-»; toda línea gravada con IGV (código 10), porque la venta no guarda si el producto era exonerado.
 */

export const UBL_NS = {
  invoice: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
  ext: 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
  ds: 'http://www.w3.org/2000/09/xmldsig#',
} as const;

/** Catálogo 06: tipo de documento de identidad. */
const DOC_SCHEME: Record<DocType, string> = { DNI: '1', CE: '4', RUC: '6', NONE: '-' };

/**
 * Escapa texto de un elemento como lo deja la canonicalización C14N (bloque 251, fase 2): solo &, < y >; los saltos de
 * línea pasan a espacio y se quitan los caracteres de control. Así el XML que se guarda ya es su forma canónica y la
 * firma se calcula sobre el mismo texto.
 */
export function xmlText(t: string): string {
  return t
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Valor de un atributo, como en C14N: &, < y comillas dobles (el > queda tal cual). */
export const xmlAttr = (t: string) => xmlText(t).replace(/&gt;/g, '>').replace(/"/g, '&quot;');

const money = (c: number) => (c / 100).toFixed(2);
const qtyXml = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, ''));
const amt = (tag: string, c: number) => `<cbc:${tag} currencyID="PEN">${money(c)}</cbc:${tag}>`;

export interface UblLine {
  qty: number;
  unit: string;
  description: string;
  /** Precio unitario con IGV (catálogo 16, tipo 01). */
  unitPriceCents: Cents;
  /** Base de la línea (sin IGV) e IGV de la línea; suman el importe con IGV. */
  baseCents: Cents;
  igvCents: Cents;
}

/** Parte cada importe con IGV en base + IGV (base redondeada al céntimo; el IGV es lo que falta). */
export function ublLines(b: Boleta): UblLine[] {
  return b.lines.map((l) => {
    const baseCents = Math.round(l.totalCents / (1 + IGV_RATE));
    return { qty: l.qty, unit: l.unit, description: l.description, unitPriceCents: l.unitPriceCents, baseCents, igvCents: l.totalCents - baseCents };
  });
}

/** Nombre del archivo para SUNAT: RUC-03-SERIE-NÚMERO (sin ceros a la izquierda en el número). */
export const ublFileName = (b: Pick<Boleta, 'ruc' | 'serie' | 'numero'>) => `${b.ruc}-03-${b.serie}-${b.numero}`;

const taxScheme = '<cac:TaxScheme><cbc:ID>1000</cbc:ID><cbc:Name>IGV</cbc:Name><cbc:TaxTypeCode>VAT</cbc:TaxTypeCode></cac:TaxScheme>';

function dateTimeParts(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` };
}

/**
 * El XML sin firmar. `ext:ExtensionContent` va vacío: ahí entra la firma. Los totales salen de la boleta (los mismos
 * que la venta y el papel); el descuento a toda la venta va como cargo/descuento global (catálogo 53, código 02).
 */
export function boletaUbl(b: Boleta): string {
  const lines = ublLines(b);
  const { date, time } = dateTimeParts(b.issuedAt);
  const sumBase = lines.reduce((a, l) => a + l.baseCents, 0);
  const discountBase = b.discountCents > 0 ? Math.round(b.discountCents / (1 + IGV_RATE)) : 0;
  const c = b.customer;
  const customerName = c?.name ?? (c ? '-' : 'CLIENTE VARIOS');
  const parts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<Invoice xmlns="${UBL_NS.invoice}" xmlns:cac="${UBL_NS.cac}" xmlns:cbc="${UBL_NS.cbc}" xmlns:ds="${UBL_NS.ds}" xmlns:ext="${UBL_NS.ext}">`,
    '<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>',
    '<cbc:UBLVersionID>2.1</cbc:UBLVersionID>',
    '<cbc:CustomizationID>2.0</cbc:CustomizationID>',
    `<cbc:ID>${xmlText(b.serie)}-${b.numero}</cbc:ID>`,
    `<cbc:IssueDate>${date}</cbc:IssueDate>`,
    `<cbc:IssueTime>${time}</cbc:IssueTime>`,
    '<cbc:InvoiceTypeCode listID="0101">03</cbc:InvoiceTypeCode>',
    `<cbc:Note languageLocaleID="1000">${xmlText(amountInWords(b.totalCents).replace(/^SON: /, ''))}</cbc:Note>`,
    '<cbc:DocumentCurrencyCode>PEN</cbc:DocumentCurrencyCode>',
    `<cac:Signature><cbc:ID>${b.ruc}</cbc:ID><cac:SignatoryParty><cac:PartyIdentification><cbc:ID>${b.ruc}</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>${xmlText(b.businessName)}</cbc:Name></cac:PartyName></cac:SignatoryParty><cac:DigitalSignatureAttachment><cac:ExternalReference><cbc:URI>#SignatureSP</cbc:URI></cac:ExternalReference></cac:DigitalSignatureAttachment></cac:Signature>`,
    `<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="6">${b.ruc}</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>${xmlText(b.businessName)}</cbc:Name></cac:PartyName><cac:PartyLegalEntity><cbc:RegistrationName>${xmlText(b.businessName)}</cbc:RegistrationName><cac:RegistrationAddress><cbc:AddressTypeCode>0000</cbc:AddressTypeCode>${b.address ? `<cac:AddressLine><cbc:Line>${xmlText(b.address)}</cbc:Line></cac:AddressLine>` : ''}</cac:RegistrationAddress></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>`,
    `<cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="${xmlAttr(c ? DOC_SCHEME[c.docType] : '-')}">${c ? xmlText(c.docNumber) : '-'}</cbc:ID></cac:PartyIdentification><cac:PartyLegalEntity><cbc:RegistrationName>${xmlText(customerName)}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>`,
  ];
  if (discountBase > 0) {
    parts.push(`<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReasonCode>02</cbc:AllowanceChargeReasonCode><cbc:MultiplierFactorNumeric>${(discountBase / sumBase).toFixed(5)}</cbc:MultiplierFactorNumeric>${amt('Amount', discountBase)}${amt('BaseAmount', sumBase)}</cac:AllowanceCharge>`);
  }
  parts.push(
    `<cac:TaxTotal>${amt('TaxAmount', b.igvCents)}<cac:TaxSubtotal>${amt('TaxableAmount', b.opGravadaCents)}${amt('TaxAmount', b.igvCents)}<cac:TaxCategory>${taxScheme}</cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>`,
    `<cac:LegalMonetaryTotal>${amt('LineExtensionAmount', b.opGravadaCents)}${amt('TaxInclusiveAmount', b.totalCents)}${discountBase > 0 ? amt('AllowanceTotalAmount', discountBase) : ''}${amt('PayableAmount', b.totalCents)}</cac:LegalMonetaryTotal>`,
  );
  lines.forEach((l, i) => {
    const unitBase = l.qty > 0 ? Math.round((l.baseCents / l.qty) * 100) / 100 : 0;
    parts.push(
      `<cac:InvoiceLine><cbc:ID>${i + 1}</cbc:ID><cbc:InvoicedQuantity unitCode="${l.unit}">${qtyXml(l.qty)}</cbc:InvoicedQuantity>${amt('LineExtensionAmount', l.baseCents)}` +
        `<cac:PricingReference><cac:AlternativeConditionPrice>${amt('PriceAmount', l.unitPriceCents)}<cbc:PriceTypeCode>01</cbc:PriceTypeCode></cac:AlternativeConditionPrice></cac:PricingReference>` +
        `<cac:TaxTotal>${amt('TaxAmount', l.igvCents)}<cac:TaxSubtotal>${amt('TaxableAmount', l.baseCents)}${amt('TaxAmount', l.igvCents)}<cac:TaxCategory><cbc:Percent>18</cbc:Percent><cbc:TaxExemptionReasonCode>10</cbc:TaxExemptionReasonCode>${taxScheme}</cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>` +
        `<cac:Item><cbc:Description>${xmlText(l.description)}</cbc:Description></cac:Item><cac:Price><cbc:PriceAmount currencyID="PEN">${(unitBase / 100).toFixed(2)}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>`,
    );
  });
  parts.push('</Invoice>');
  // Sin saltos entre etiquetas: lo que se firma es exactamente este texto (sin la declaración XML).
  return parts[0] + '\n' + parts.slice(1).join('');
}

/**
 * Lo que SUNAT revisa entre las líneas y la cabecera (con su tolerancia de S/ 1.00): las bases de las líneas menos el
 * descuento ≈ op. gravada, y base + IGV = total. Devuelve los problemas; vacío = cuadra.
 */
export function ublProblems(b: Boleta): string[] {
  const lines = ublLines(b);
  const out: string[] = [];
  const sumBase = lines.reduce((a, l) => a + l.baseCents, 0);
  const discountBase = b.discountCents > 0 ? Math.round(b.discountCents / (1 + IGV_RATE)) : 0;
  if (Math.abs(sumBase - discountBase - b.opGravadaCents) > 100) out.push(`Las bases de las líneas (${money(sumBase - discountBase)}) no cuadran con la op. gravada (${money(b.opGravadaCents)})`);
  if (b.opGravadaCents + b.igvCents !== b.totalCents) out.push('Op. gravada + IGV no es el total');
  if (!lines.length) out.push('La boleta no tiene líneas');
  return out;
}
