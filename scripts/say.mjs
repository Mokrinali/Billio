// Messages for Billio.cmd, in Georgian and English. Printed by node because cmd.exe misreads UTF-8
// text inside a batch file. Uses only built-in modules: it runs before the libraries are installed.
const MESSAGES = {
  install: ['პირველი გაშვება: საჭირო ფაილების დაყენება, რამდენიმე წუთი...', 'First run: installing, this takes a few minutes...'],
  update: ['ახალი ვერსიის შემოწმება...', 'Checking for updates...'],
  reinstall: ['ახალი ვერსიის ბიბლიოთეკების დაყენება...', 'Installing the new version...'],
  start: [
    'Billio ეშვება. ბრაუზერი თავისით გაიხსნება: http://127.0.0.1:5173\n  ამ ფანჯარას ნუ დახურავ, სანამ Billio-თი სარგებლობ. გასაჩერებლად: Ctrl+C',
    'Billio is starting. Keep this window open while you use it.',
  ],
  failed: ['დაყენება ვერ მოხერხდა. შეამოწმე ინტერნეტი და სცადე თავიდან.', 'Installation failed. Check the internet connection and try again.'],
};

const message = MESSAGES[process.argv[2]];
if (message) console.log(`\n  ${message[0]}\n  ${message[1]}\n`);
