# Billio

ინვოისების პროგრამა.

## რა უნდა იყოს კომპიუტერზე

- [Node.js](https://nodejs.org) 22 ან უფრო ახალი
- [Git](https://git-scm.com)

## დაყენება (ერთხელ)

```
git clone https://github.com/Mokrinali/Billio.git
cd Billio
npm install
```

ბიბლიოთეკები, ქეში და ბაზა ინახება იმავე საქაღალდეში, სადაც პროექტი ჩამოიწერა.

## გაშვება

```
npm run dev
```

შემდეგ ბრაუზერში გახსენი http://127.0.0.1:5173

პირველ გაშვებაზე ბაზა თავისით იქმნება (`data/billio.db`). გასაჩერებლად ტერმინალში დააჭირე Ctrl+C.

## განახლება

```
git pull
npm install
npm run dev
```

ბაზის ახალი ცვლილებები გაშვებისას თავისით ემატება, ძველი მონაცემები არ იკარგება.

## შემოწმება (დეველოპერებისთვის)

```
npm test
npm run typecheck
```

ბრაუზერის შემოწმება. ის თავად უშვებს პროგრამის ცალკე ასლს სატესტო ბაზით, ასე რომ ნამდვილ მონაცემებს არ ეხება:

```
node scripts/run.mjs playwright install chromium
npm run check:ui
```
