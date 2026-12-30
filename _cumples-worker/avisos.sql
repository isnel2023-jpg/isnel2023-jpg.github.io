-- Un renglón por aviso. Se corre una sola vez en la base de cada floristería.
-- dia = día del cumpleaños con año (2027-01-14): así cada persona recibe un solo aviso por año.
CREATE TABLE IF NOT EXISTS avisos (
  telefono TEXT NOT NULL, dia TEXT NOT NULL, quien TEXT NOT NULL, estado TEXT NOT NULL,
  creado TEXT NOT NULL, sid TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', respuesta TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (telefono, dia, quien)
) WITHOUT ROWID;
-- Vendedores conectados al bot de Telegram de esa floristería.
CREATE TABLE IF NOT EXISTS vendedores (chat TEXT PRIMARY KEY, nombre TEXT NOT NULL, creado TEXT NOT NULL) WITHOUT ROWID;
