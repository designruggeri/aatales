'use strict';
// Avvio per hosting con cPanel («Setup Node.js App», Phusion Passenger).
// Passenger carica il file di avvio con require(): server/server.js da solo in
// quel caso non si mette in ascolto, quindi lo facciamo qui. PORT può essere
// anche il percorso di un socket fornito dall'hosting.
const { server } = require('./server/server.js');

const port = process.env.PORT || 8080;
server.listen(port, () => console.log(`GDT Pocket è attivo (${port})`));
