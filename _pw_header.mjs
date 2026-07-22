import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });

await page.goto('http://localhost:5173/#flightdebrief', { waitUntil: 'networkidle' });
await page.waitForSelector('text=חיפוש גיחה', { timeout: 15000 });
await page.screenshot({ path: 'shot_header_search.png' });

const fileInput = await page.$('input[type="file"]');
await fileInput.setInputFiles('C:\\Users\\eliea\\Documents\\CodeProjects\\Flytics\\backend\\flightdebrief\\fixtures\\sample-flight.csv');
await page.waitForSelector('text=חזרה לחיפוש', { timeout: 15000 });
await page.waitForTimeout(500);
await page.screenshot({ path: 'shot_header_debrief.png' });

console.log('ERRORS:', JSON.stringify(errors));
await browser.close();
