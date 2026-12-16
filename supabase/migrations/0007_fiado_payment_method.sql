-- Sexta tanda (bloque 59), parte 1: el medio de pago "fiado".
-- Va solo en su archivo porque un valor nuevo de un enum no se puede usar en la misma transacción
-- en que se agrega; 0008 ya lo usa.
alter type payment_method add value if not exists 'fiado';
