'use strict';
// Diccionario para detectar errores de tipeo (electron/spelling.js y names.js).
// Las formas están bien escritas, con tildes. Se puede ampliar sin tocar el resto del código.

// Nombres de pila frecuentes en la Argentina.
const FIRST_NAMES = `
Agustín Agustina Alan Alberto Alejandra Alejandro Alexis Alfredo Alicia Alma Ana Andrea Andrés Ángel Ángela Ángeles
Antonella Antonio Ariel Armando Arturo Aylén Azul Bautista Beatriz Benicio Benjamín Bianca Brenda Bruno Camila
Candela Carina Carla Carlos Carmen Carolina Catalina Cecilia César Claudia Claudio Clara Constanza Cristian
Cristina Damián Daniel Daniela Dante Darío David Débora Delfina Diego Dolores Eduardo Elena Elías Emiliano Emilia
Emilio Emma Enrique Enzo Ernesto Esteban Estela Eugenia Eva Evangelina Ezequiel Fabián Facundo Federico Felipe
Fernanda Fernando Florencia Francisco Franco Gabriel Gabriela Gastón Gerardo Germán Gimena Gisela Gonzalo
Graciela Guadalupe Guido Guillermo Gustavo Héctor Hernán Horacio Hugo Ignacio Inés Irene Isabel Isabella Iván
Jazmín Javier Jesús Jimena Joaquín Jorge José Josefina Juan Juana Julia Julián Juliana Julieta Julio Karen
Laura Lautaro Leandro Leonardo Leonel Liliana Lionel Lisandro Lorena Lorenzo Lucas Lucía Luciana Luciano Lucio
Luis Luisa Luna Magalí Malena Manuel Marcela Marcelo Marcos Margarita María Mariana Mariano Maricel Marina Mario
Marta Martina Martín Mateo Matías Maximiliano Máximo Melina Mercedes Micaela Miguel Milagros Milena Mónica Nahuel
Natalia Natividad Nicolás Noelia Norma Octavio Olivia Omar Óscar Pablo Paloma Paola Patricia Patricio Paula
Pedro Pilar Rafael Ramiro Ramón Raúl Rebeca Renata Ricardo Roberto Rocío Rodolfo Rodrigo Rogelio Román Romina
Rosa Rosario Rubén Ruth Sabrina Salvador Samuel Santiago Santino Sara Sebastián Sergio Silvana Silvia Simón
Sofía Sol Soledad Susana Tadeo Tamara Teresa Thiago Tobías Tomás Uriel Valentín Valentina Valeria Vanesa
Verónica Vicente Victoria Víctor Virginia Walter Ximena Yamila Yanina Zoe
`.trim().split(/\s+/);

// Apellidos frecuentes con tilde (u otra grafía que suele escribirse mal).
const SURNAMES = `
Acosta Aguirre Álvarez Benítez Cabrera Castro Díaz Domínguez Fernández Ferreyra Figueroa Flores García Giménez
Gómez González Gutiérrez Hernández Herrera Ibáñez Jiménez Juárez Ledesma López Luna Martínez Medina Méndez Molina
Morales Muñoz Núñez Ortiz Pérez Peralta Ramírez Ramos Ríos Rodríguez Rojas Romero Ruiz Sánchez Silva Sosa Suárez
Torres Vázquez Vega Velázquez Villalba Báez Chávez Cáceres Martín Márquez Galván Godoy Gallardo Ojeda Páez
Quiroga Rivero Toledo Valdez Vera Zárate Arias Ávila Bustos Coronel Duarte Espinoza Farías Ferrari Gil Guzmán
Leiva Lucero Maldonado Mansilla Miranda Montenegro Moreno Navarro Olivera Ortega Pereyra Ponce Quiroz Rey
Ríos Salazar Sandoval Sotelo Tapia Vargas Vidal Villegas Agüero Ojeda Méndez Ocampo Aráoz Belén Echeverría
`.trim().split(/\s+/);

// Provincias argentinas.
const PROVINCES = [
  'Buenos Aires', 'Ciudad Autónoma de Buenos Aires', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba', 'Corrientes',
  'Entre Ríos', 'Formosa', 'Jujuy', 'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta',
  'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe', 'Santiago del Estero', 'Tierra del Fuego', 'Tucumán',
];

// Ciudades y localidades (La Plata y alrededores primero).
const CITIES = [
  'La Plata', 'Berisso', 'Ensenada', 'Gonnet', 'Manuel B. Gonnet', 'City Bell', 'Villa Elisa', 'Tolosa', 'Los Hornos',
  'Ringuelet', 'Villa Elvira', 'Altos de San Lorenzo', 'Melchor Romero', 'Abasto', 'Lisandro Olmos', 'Gorina',
  'Arturo Seguí', 'Joaquín Gorina', 'Hernández', 'Brandsen', 'Magdalena', 'Punta Lara', 'Quilmes', 'Berazategui',
  'Florencio Varela', 'Avellaneda', 'Lanús', 'Lomas de Zamora', 'Banfield', 'Adrogué', 'Temperley', 'San Isidro',
  'Tigre', 'Morón', 'Merlo', 'Moreno', 'San Justo', 'La Matanza', 'Pilar', 'Escobar', 'Zárate', 'Campana', 'Luján',
  'Mar del Plata', 'Bahía Blanca', 'Tandil', 'Olavarría', 'Azul', 'Necochea', 'Junín', 'Pergamino', 'San Nicolás',
  'Chascomús', 'Cañuelas', 'Rosario', 'Santa Fe', 'Paraná', 'Córdoba', 'Villa María', 'Río Cuarto', 'Mendoza',
  'San Rafael', 'San Miguel de Tucumán', 'Salta', 'San Salvador de Jujuy', 'Resistencia', 'Posadas', 'Neuquén',
  'Bariloche', 'San Carlos de Bariloche', 'Viedma', 'Rawson', 'Trelew', 'Comodoro Rivadavia', 'Río Gallegos',
  'Ushuaia', 'Santa Rosa', 'San Luis', 'San Juan', 'La Rioja', 'Catamarca', 'Formosa', 'Corrientes',
  'Santiago del Estero', 'Concordia', 'Gualeguaychú', 'Buenos Aires', 'Montevideo', 'Asunción', 'Santiago',
  'Lima', 'La Paz', 'Caracas', 'Bogotá', 'Quito', 'San Pablo', 'Río de Janeiro', 'Madrid', 'Roma',
];

// Países (en «Nacionalidad» pueden aparecer escritos como país). «Argentina» no está: en ese campo es gentilicio.
const COUNTRIES = [
  'Bolivia', 'Brasil', 'Chile', 'Colombia', 'Costa Rica', 'Cuba', 'Ecuador', 'El Salvador', 'Guatemala', 'Haití',
  'Honduras', 'México', 'Nicaragua', 'Panamá', 'Paraguay', 'Perú', 'Puerto Rico', 'República Dominicana', 'Uruguay',
  'Venezuela', 'Estados Unidos', 'Canadá', 'España', 'Italia', 'Francia', 'Alemania', 'Portugal', 'Reino Unido',
  'Inglaterra', 'Irlanda', 'Suiza', 'Austria', 'Bélgica', 'Holanda', 'Países Bajos', 'Grecia', 'Polonia', 'Rusia',
  'Ucrania', 'Suecia', 'Noruega', 'Dinamarca', 'Finlandia', 'China', 'Taiwán', 'Japón', 'Corea', 'Corea del Sur',
  'India', 'Israel', 'Líbano', 'Siria', 'Turquía', 'Australia', 'Nueva Zelanda', 'Sudáfrica', 'Marruecos', 'Egipto',
  'Armenia', 'Rumania', 'Hungría', 'Croacia', 'Serbia',
];

// Gentilicios (masculino y femenino; los de una sola forma, una vez).
const GENTILICIOS = `
argentino argentina uruguayo uruguaya paraguayo paraguaya chileno chilena boliviano boliviana peruano peruana
brasileño brasileña venezolano venezolana colombiano colombiana ecuatoriano ecuatoriana mexicano mexicana
cubano cubana panameño panameña costarricense dominicano dominicana salvadoreño salvadoreña guatemalteco
guatemalteca hondureño hondureña nicaragüense puertorriqueño puertorriqueña haitiano haitiana español española
italiano italiana francés francesa alemán alemana portugués portuguesa inglés inglesa británico británica
irlandés irlandesa estadounidense norteamericano norteamericana canadiense chino china japonés japonesa coreano
coreana ruso rusa ucraniano ucraniana polaco polaca griego griega sirio siria libanés libanesa israelí turco turca
australiano australiana suizo suiza belga holandés holandesa neerlandés neerlandesa sueco sueca noruego noruega
danés danesa finlandés finlandesa austríaco austríaca indio india taiwanés taiwanesa sudafricano sudafricana
marroquí egipcio egipcia armenio armenia rumano rumana húngaro húngara checo checa croata serbio serbia
`.trim().split(/\s+/);

// Profesiones y palabras que suelen acompañarlas («Profesora de inglés», «Empleado público»), en minúscula y con tildes.
const PROFESSION_WORDS = `
estudiante estudiantes estudia estudiando empleado empleada docente comerciante policía músico música bioquímico
bioquímica ama casa operario operaria médico médica ingeniero ingeniera informático informática enfermero enfermera
electricista constructor constructora cocinero cocinera chofer arquitecto arquitecta administrativo administrativa
abogado abogada tesorero tesorera técnico técnica sistemas tatuador tatuadora seguridad restaurador restauradora
psicólogo psicóloga jubilado jubilada programador programadora profesor profesora inglés educación física historia
filosofía pintor pintora periodista peluquero peluquera paramédico paramédica panadero panadera operador operadora
radio oficial penitenciario penitenciaria milico mecánico mecánica masajista maestro maestra mayor obras licenciado
licenciada obstetricia obstetra psicología diseño gráfico gráfica inspector inspectora electrónico electrónica
aeronáutico aeronáutica guía turismo escultor escultora entrenador entrenadora empresa servicio servicios público
pública judicial farmacia comercio electromecánico electromecánica doctor doctora química químico diseñador diseñadora
contador contadora cirujano cirujana chef biotecnólogo biotecnóloga autónomo autónoma artista arqueólogo arqueóloga
antropólogo antropóloga albañil niñera infantil veterinario veterinaria odontólogo odontóloga kinesiólogo
kinesióloga nutricionista fotógrafo fotógrafa cocina gastronomía actor actriz bailarín bailarina vendedor vendedora
cajero cajera mozo moza carpintero carpintera plomero gasista herrero jardinero jardinera agricultor productor
productora desarrollador desarrolladora analista contable secretario secretaria recepcionista bombero bombera
militar gendarme desocupado desocupada comunicación social trabajador trabajadora independiente monotributista
investigador investigadora becario becaria científico científica biólogo bióloga físico geólogo geóloga
farmacéutico farmacéutica traductor traductora escritor escritora editor editora universitario universitaria
primaria secundaria terciario arte artes marciales matemática matemático lengua literatura música danza teatro
administración contabilidad economía economista derecho medicina enfermería odontología arquitectura ingeniería
abogacía periodismo comunicador comunicadora locutor locutora estética esteticista cosmetóloga manicura barbero
repartidor repartidora cadete delivery remisero taxista camionero transportista vigilador vigiladora sereno
portero encargado encargada gerente director directora preceptor preceptora bibliotecaria bibliotecario
auxiliar asistente ayudante consultor consultora abogado ama amo
`.trim().split(/\s+/);

// Siglas y nombres que en una profesión conservan sus mayúsculas.
const PROFESSION_KEEP = ['CONICET', 'UNLP', 'Chi Kung', 'Kung Fu', 'Tai Chi', 'Taiji', 'Wing Chun', 'Bagua', 'Qi Gong'];

// Palabras comunes en nombres de productos (Compras): se corrigen el tipeo y las tildes («remra» → «remera»,
// «pantalon» → «pantalón»). Las que no están acá (marcas, nombres) quedan como se escribieron.
const PRODUCT_WORDS = `
remera remeras buzo buzos pantalón pantalones campera camperas chaqueta chaquetas chomba chombas musculosa musculosas
polera poleras jogging short shorts calza calzas kimono kimonos uniforme uniformes traje trajes cuellito cuellitos
bufanda gorra gorras gorro gorros medias zapatilla zapatillas calzado faja fajas cinturón cinturones bolso bolsos
mochila mochilas riñonera riñoneras llavero llaveros botella botellas termo termos matero materos mate mates
bombilla bombillas yerbera azucarera taza tazas vaso vasos guante guantes protector protectores bucal tibial tibiales
inguinal casco cascos pechera pecheras canillera canilleras venda vendas espada espadas sable sables abanico abanicos
bastón bastones lanza lanzas cuchillo cuchillos puñal puñales palo palos libro libros manual manuales cuaderno
cuadernos agenda agendas calendario calendarios póster pósters parche parches bordado bordada estampado estampada
sticker stickers calco calcos negro negra negros negras blanco blanca blancos blancas rojo roja rojos rojas azul
azules gris grises verde verdes amarillo amarilla dorado dorada plateado plateada bordó celeste celestes naranja
violeta manga mangas corta cortas larga largas algodón seda polar frisa entrenamiento competencia práctica escuela
niño niña niños niñas adulto adulta adultos adultas infantil talle talles logo grande grandes mediano mediana
pequeño pequeña madera metal acero cuero tela
`.trim().split(/\s+/);

// Nombres que en un producto conservan sus mayúsculas.
const PRODUCT_KEEP = ['Mei Hua', 'Kung Fu', 'Tai Chi', 'Taiji', 'Wing Chun', 'Bagua', 'Bagua Zhang', 'Qi Gong', 'Chi Kung', 'Tui Shou', 'Sanda', 'Shaolin'];

module.exports = { FIRST_NAMES, SURNAMES, PROVINCES, CITIES, COUNTRIES, GENTILICIOS, PROFESSION_WORDS, PROFESSION_KEEP, PRODUCT_WORDS, PRODUCT_KEEP };
