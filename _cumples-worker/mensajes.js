// Texto del aviso, en el idioma en que se registró el cliente.
const QUIEN = {
  mama: ['tu mamá', "your mom's"], esposa: ['tu esposa', "your wife's"], novia: ['tu novia', "your girlfriend's"],
  esposo: ['tu esposo', "your husband's"], novio: ['tu novio', "your boyfriend's"], hija: ['tu hija', "your daughter's"],
  hermana: ['tu hermana', "your sister's"], abuela: ['tu abuela', "your grandmother's"], suegra: ['tu suegra', "your mother-in-law's"],
  tia: ['tu tía', "your aunt's"], amiga: ['tu amiga', "your friend's"], papa: ['tu papá', "your dad's"]
};
const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Lo que escribe la gente en el formulario solo entra si son letras: nadie puede meter un enlace en un SMS nuestro.
const letras = v => /^[\p{L}\p{M}][\p{L}\p{M} '’-]{0,29}$/u.test(v || '') ? v : '';
const primerNombre = v => letras(String(v || '').trim().split(/\s+/)[0]).slice(0, 20);

/** fecha 'MM-DD' tal como la escribió el cliente. */
export function texto({ negocio, nombre, quien, fecha, idioma }) {
  const en = idioma === 'en', n = primerNombre(nombre), [m, d] = fecha.split('-').map(Number);
  const q = Object.hasOwn(QUIEN, quien) ? QUIEN[quien][en ? 1 : 0] : '', otra = q ? '' : letras(quien);
  if (en) {
    const dia = `${MONTH[m - 1]} ${d}`;
    return `${negocio}: Hi${n && ' ' + n}! ` + (q ? `${q[0].toUpperCase() + q.slice(1)} birthday is ${dia}.` : `A special birthday is coming up on ${dia}${otra && ` (${otra})`}.`) +
      ' Would you like to send a bouquet? Reply YES and we will help you choose it. Reply STOP to opt out.';
  }
  const dia = `${d} de ${MES[m - 1]}`;
  return `${negocio}: ¡Hola${n && ' ' + n}! ` + (q ? `El ${dia} es el cumpleaños de ${q}.` : `El ${dia} es un cumpleaños especial${otra && ` (${otra})`}.`) +
    ' ¿Quieres mandarle un ramo? Responde SÍ y te ayudamos a escogerlo. Responde STOP para cancelar.';
}
