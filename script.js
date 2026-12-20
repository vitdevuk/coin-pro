"use strict";

/* Currency converter with a calculator.
   Every rate comes from the Frankfurter API (https://frankfurter.dev)
   or from the copy of its last answer saved in this browser. */

// ---------- Settings ----------
const API_URL = "https://api.frankfurter.dev/v2";
const REFRESH_INTERVAL_MS = 60 * 60 * 1000; // 60 minutes
const DEFAULT_FROM = "GBP";
const DEFAULT_TO = "EUR";

// Names under which things are saved in this browser (localStorage)
const STORAGE = {
  currencies: "currencyApp.currencies",
  rates: "currencyApp.rates.", // the "From" currency code is added to it
  country: "currencyApp.country",
  language: "currencyApp.language",
  theme: "currencyApp.theme"
};

// The texts in every language are in languages.js (LOCALES, RTL_LANGUAGES, TEXTS).

// Two-letter country codes (ISO 3166-1). The country names come from the browser itself.
const COUNTRY_CODES = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT " +
  "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW"
).split(" ");

// ---------- Page elements ----------
const languageSelect = document.getElementById("language");
const themeButtons = document.getElementById("themes");
const todayText = document.getElementById("today");
const countrySelect = document.getElementById("country");
const amountInput = document.getElementById("amount");
const fromSelect = document.getElementById("from-currency");
const toSelect = document.getElementById("to-currency");
const swapButton = document.getElementById("swap-button");
const refreshButton = document.getElementById("refresh-button");
const resultText = document.getElementById("result");
const rateLine = document.getElementById("rate-line");
const rateDate = document.getElementById("rate-date");
const statusText = document.getElementById("status");
const useResultButton = document.getElementById("use-result-button");
const calcExpression = document.getElementById("calc-expression");
const calcDisplay = document.getElementById("calc-display");
const calcKeys = document.getElementById("calc-keys");
const stage = document.querySelector(".stage");
const app = document.querySelector(".app");
const modeButtons = document.getElementById("modes");
const bankLine = document.getElementById("bank-line");

// ---------- State ----------
let language = "en";
let currencyList = [];      // [{ code: "GBP", name: "British Pound" }, ...] from the API
// Rates in use: { base: "GBP", downloadedAt: time, quotes: { EUR: { rate, date }, ... } }
let currentRates = null;
let usingSavedCopy = false; // true when currentRates came from localStorage
let isLoading = true;       // the first download starts as soon as the page opens
let loadProblem = "";       // "" = no problem, "offline", or the error code of the rate service
let convertedAmount = null; // the last result, for the "Use converter result" button
let providerList = null;    // the sources of the rate service: [{ key, name, country_code }, ...]

let calcEntry = "0";               // the number on the calculator screen, kept as text
let calcFirstNumber = null;        // the number entered before the operator
let calcOperator = null;           // "+", "-", "*" or "/"
let calcStartNewNumber = true;     // the next digit replaces the screen instead of adding to it
let calcSecondNumberGiven = false; // a number was entered after the operator

// ---------- Saved copies (localStorage) ----------
function saveCopy(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    // Storage is full or blocked. The app still works while online.
  }
}

function readCopy(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch (error) {
    return null;
  }
}

// ---------- Language ----------
// Gives a text in the chosen language and fills in its {placeholders}.
function text(key, values = {}) {
  let line = TEXTS[language][key];
  for (const [name, value] of Object.entries(values)) {
    line = line.replace("{" + name + "}", value);
  }
  return line;
}

// Rewrites everything on the page in the chosen language.
function applyLanguage() {
  document.documentElement.lang = language;
  // Arabic, Persian and Hebrew are written from right to left
  document.documentElement.dir = RTL_LANGUAGES.includes(language) ? "rtl" : "ltr";
  for (const element of document.querySelectorAll("[data-i18n]")) {
    element.textContent = text(element.dataset.i18n);
  }
  for (const element of document.querySelectorAll("[data-i18n-label]")) {
    element.setAttribute("aria-label", text(element.dataset.i18nLabel));
  }
  showToday();
  fillCountryList();
  fillCurrencyLists();
  showConversion();
  showCalculator();
  showBankRate();
}

languageSelect.addEventListener("change", () => {
  language = languageSelect.value;
  saveCopy(STORAGE.language, language);
  applyLanguage();
});

// ---------- Colour theme ----------
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  for (const button of themeButtons.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.theme === theme));
  }
}

themeButtons.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (button) {
    applyTheme(button.dataset.theme);
    saveCopy(STORAGE.theme, button.dataset.theme);
  }
});

// ---------- Date and country bar ----------
// "Tuesday, 1 December 2026", in the chosen language
function showToday() {
  todayText.textContent = new Date().toLocaleDateString(LOCALES[language], {
    weekday: "long", day: "numeric", month: "long", year: "numeric"
  });
}

// Works out the country from the device's time zone, for example "Europe/London" -> "GB".
// Nothing is sent anywhere: the time zone lists are built into the browser.
function detectCountry() {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const code of COUNTRY_CODES) {
    const locale = new Intl.Locale("und-" + code);
    const zones = locale.getTimeZones ? locale.getTimeZones() : locale.timeZones;
    if (zones && zones.includes(timeZone)) {
      return code;
    }
  }
  // Browsers without time zone lists: use the region of the browser language ("en-GB" -> "GB").
  return new Intl.Locale(navigator.language).region || "";
}

// Fills the country list in the chosen language and keeps the selected country.
function fillCountryList() {
  const selected = countrySelect.value || readCopy(STORAGE.country) || detectCountry();
  const countryNames = new Intl.DisplayNames([LOCALES[language]], { type: "region" });
  const options = COUNTRY_CODES
    .map((code) => new Option(countryNames.of(code), code))
    .sort((a, b) => a.text.localeCompare(b.text, LOCALES[language]));
  countrySelect.replaceChildren(new Option(text("chooseCountry"), ""), ...options);
  countrySelect.value = selected;
}

countrySelect.addEventListener("change", () => {
  saveCopy(STORAGE.country, countrySelect.value);
  showBankRate();
});

// ---------- Talking to the API ----------
// Downloads JSON. On failure it throws an error whose message is "offline" or the error code.
async function downloadJson(path) {
  let response;
  try {
    // "no-store" skips the browser cache, so Refresh really asks the server.
    response = await fetch(API_URL + path, { cache: "no-store" });
  } catch (error) {
    throw new Error("offline");
  }
  if (!response.ok) {
    throw new Error(String(response.status));
  }
  return response.json();
}

// Gets the list of every currency the API offers, or else the saved copy of that list.
async function loadCurrencies() {
  try {
    const list = await downloadJson("/currencies");
    currencyList = list.map((item) => ({ code: item.iso_code, name: item.name }));
    saveCopy(STORAGE.currencies, currencyList);
  } catch (error) {
    loadProblem = error.message;
    currencyList = readCopy(STORAGE.currencies) || [];
  }
  fillCurrencyLists();
}

// English shows the names the API gives. Other languages use the names the browser
// knows for normal 3-letter currency codes, and the API name for everything else.
function currencyName(currency, browserNames) {
  if (language !== "en" && currency.code.length === 3) {
    try {
      const name = browserNames.of(currency.code);
      if (name && name !== currency.code) {
        return name;
      }
    } catch (error) {
      // The browser does not know this code: use the API name below.
    }
  }
  return currency.name;
}

// Fills both dropdowns, e.g. "GBP - British Pound", and keeps the selected currencies.
function fillCurrencyLists() {
  if (currencyList.length === 0) {
    return;
  }
  const selectedFrom = fromSelect.value || DEFAULT_FROM;
  const selectedTo = toSelect.value || DEFAULT_TO;
  const browserNames = new Intl.DisplayNames([LOCALES[language]], { type: "currency" });
  for (const select of [fromSelect, toSelect]) {
    select.replaceChildren(...currencyList.map(
      (currency) => new Option(currency.code + " - " + currencyName(currency, browserNames), currency.code)
    ));
  }
  fromSelect.value = selectedFrom;
  toSelect.value = selectedTo;
}

// Gets the rates for the "From" currency: from the API, or else from the saved copy.
async function loadRates() {
  const base = fromSelect.value;
  isLoading = true;
  showConversion();

  let rates;
  let fromSavedCopy = false;
  let problem = "";
  try {
    const rows = await downloadJson("/rates?base=" + base);
    const quotes = {};
    for (const row of rows) {
      quotes[row.quote] = { rate: row.rate, date: row.date };
    }
    rates = { base: base, downloadedAt: Date.now(), quotes: quotes };
    saveCopy(STORAGE.rates + base, rates);
  } catch (error) {
    problem = error.message;
    rates = readCopy(STORAGE.rates + base);
    fromSavedCopy = true;
  }

  // The user picked another currency while we waited: that newer request wins.
  if (base !== fromSelect.value) {
    return;
  }
  currentRates = rates;
  usingSavedCopy = fromSavedCopy;
  loadProblem = problem;
  isLoading = false;
  showConversion();
  fitToWindow();
  showBankRate();
}

// Runs at start, every 60 minutes, and when Refresh is pressed.
async function refreshRates() {
  if (fromSelect.options.length === 0) {
    await loadCurrencies();
  }
  if (fromSelect.options.length === 0) {
    isLoading = false;
    showConversion();
    return;
  }
  await loadRates();
}

// ---------- Showing the conversion ----------
function formatAmount(value) {
  return value.toLocaleString(LOCALES[language], { minimumFractionDigits: 2, maximumFractionDigits: 10 });
}

// 2 decimal places for normal amounts, 6 significant digits for amounts below 1.
function roundAmount(value) {
  return Number(Math.abs(value) >= 1 ? value.toFixed(2) : value.toPrecision(6));
}

// At least 4 decimal places for rates from 1 up; small rates are shown as the API gives them.
function formatRate(rate) {
  return rate.toLocaleString(LOCALES[language], {
    minimumFractionDigits: rate >= 1 ? 4 : 0, maximumFractionDigits: 10
  });
}

// "2026-12-01" -> "1 December 2026"
function formatDate(isoDate) {
  return new Date(isoDate + "T00:00:00").toLocaleDateString(LOCALES[language], {
    day: "numeric", month: "long", year: "numeric"
  });
}

function formatDateTime(time) {
  return new Date(time).toLocaleString(LOCALES[language], {
    day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit"
  });
}

// The last download problem as a plain sentence.
function problemText() {
  return loadProblem === "offline" ? text("noConnection") : text("serviceError", { code: loadProblem });
}

// Chooses the status line. Returns the message and whether it is a warning.
function chooseStatus(quote, from, to) {
  if (isLoading) {
    return [text("loading"), false];
  }
  if (fromSelect.options.length === 0) {
    return [problemText() + " " + text("noList"), true];
  }
  if (!quote) {
    return loadProblem
      ? [problemText() + " " + text("noSaved", { from: from }), true]
      : [text("noRate", { from: from, to: to }), true];
  }
  if (!usingSavedCopy) {
    return [text("upToDate"), false];
  }
  const date = formatDate(quote.date);
  return loadProblem === "offline"
    ? [text("offline", { date: date }), true]
    : [problemText() + " " + text("savedFrom", { date: date }), true];
}

// Redraws the result, the rate, the dates and the status line.
function showConversion() {
  const from = fromSelect.value;
  const to = toSelect.value;
  const quote = currentRates && currentRates.base === from ? currentRates.quotes[to] : null;
  convertedAmount = null;

  if (!quote) {
    resultText.textContent = "—";
    rateLine.textContent = "";
    rateDate.textContent = "";
  } else {
    const amount = amountInput.valueAsNumber; // NaN when the field is empty
    if (Number.isNaN(amount)) {
      resultText.textContent = text("enterAmount");
    } else {
      convertedAmount = roundAmount(amount * quote.rate);
      resultText.textContent =
        formatAmount(amount) + " " + from + " = " + formatAmount(convertedAmount) + " " + to;
    }
    rateLine.textContent = "1 " + from + " = " + formatRate(quote.rate) + " " + to;
    // The API gives the date of each rate but no time of day, so the download time is shown under it.
    rateDate.textContent = text("rateDate", { date: formatDate(quote.date) }) +
      "\n" + text("downloaded", { time: formatDateTime(currentRates.downloadedAt) });
  }

  const [message, isWarning] = chooseStatus(quote, from, to);
  statusText.textContent = message;
  statusText.classList.toggle("is-warning", isWarning);
  useResultButton.disabled = convertedAmount === null;
}

// ---------- The central bank of the chosen country ----------
// Countries that use the euro: their central bank rate is the European Central Bank's.
const EURO_COUNTRIES = "AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK".split(" ");

// Finds the rate source that belongs to a country, e.g. "GB" -> Bank of England.
function findBank(country) {
  if (EURO_COUNTRIES.includes(country)) {
    return providerList.find((provider) => provider.key === "ECB");
  }
  const sources = providerList.filter((provider) => provider.country_code === country);
  return sources.find((provider) => provider.name.includes("Bank")) || sources[0];
}

// Shows that bank's own rate for the chosen pair, with the bank's name and the date of its rate.
// The line stays empty when the country has no source in the service, when that bank
// does not publish this pair, or when there is no internet.
async function showBankRate() {
  const country = countrySelect.value;
  const from = fromSelect.value;
  const to = toSelect.value;
  bankLine.textContent = "";
  if (!country || !from || from === to) {
    return;
  }
  try {
    if (!providerList) {
      providerList = await downloadJson("/providers");
    }
    const bank = findBank(country);
    if (!bank) {
      return;
    }
    const quote = await downloadJson("/providers/" + bank.key + "/rate/" + from + "/" + to);
    // Something was changed while we waited: the newer request will fill the line.
    if (country !== countrySelect.value || from !== fromSelect.value || to !== toSelect.value) {
      return;
    }
    bankLine.textContent = bank.name + ": 1 " + from + " = " + formatRate(quote.rate) + " " + to +
      " (" + formatDate(quote.date) + ")";
  } catch (error) {
    // No rate from this bank: the line stays empty.
  }
  fitToWindow();
}

// ---------- The two halves of the device (a narrow screen shows one at a time) ----------
function showMode(mode) {
  app.dataset.mode = mode;
  for (const button of modeButtons.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
  fitToWindow();
}

modeButtons.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (button) {
    showMode(button.dataset.mode);
  }
});

// ---------- Fit to the window ----------
// Chooses the layout from the shape of the window, then scales the whole device
// so that all of it fits the window without scrolling and fills it.
//   "wide"   - the window is wider than tall: three columns side by side
//   "tall"   - the window is taller than wide: converter above, calculator below
//   "single" - a small upright screen (a phone): one half at a time
const LAYOUT_MIN_WIDTH = { wide: 1000, tall: 520, single: 520 }; // the narrowest each layout may get
const SMALLEST_SCALE = 0.75; // below this, an upright window shows one half at a time
const LARGEST_SCALE = 1.5;

// Tries one layout and returns the scale at which it fits the window.
// The height of the device depends on its width, so the answer is refined in a few rounds.
function scaleFor(layout) {
  const widestScale = Math.min(LARGEST_SCALE, window.innerWidth / LAYOUT_MIN_WIDTH[layout]);
  let scale = widestScale;
  app.dataset.layout = layout;
  stage.style.zoom = 1;
  for (let round = 0; round < 4; round++) {
    stage.style.width = window.innerWidth / scale + "px"; // the width the device will have at this scale
    scale = Math.min(widestScale, window.innerHeight / stage.offsetHeight);
  }
  return scale;
}

function fitToWindow() {
  let scale;
  if (window.innerWidth > window.innerHeight) {
    scale = scaleFor("wide");
  } else {
    scale = scaleFor("tall");
    if (scale < SMALLEST_SCALE) {
      scale = scaleFor("single");
    }
  }
  stage.style.width = ""; // back to the full width of the window
  stage.style.zoom = scale;
  // Last check: if the page is still a little taller than the window, shrink step by step.
  for (let round = 0; round < 10 && document.documentElement.scrollHeight > window.innerHeight; round++) {
    scale *= 0.98;
    stage.style.zoom = scale;
  }
}

window.addEventListener("resize", fitToWindow);

// ---------- Converter events ----------
amountInput.addEventListener("input", showConversion);
toSelect.addEventListener("change", () => {
  showConversion();
  showBankRate();
});
fromSelect.addEventListener("change", loadRates);
refreshButton.addEventListener("click", refreshRates);

swapButton.addEventListener("click", () => {
  const oldFrom = fromSelect.value;
  fromSelect.value = toSelect.value;
  toSelect.value = oldFrom;
  loadRates();
});

// ---------- Calculator ----------
const OPERATOR_SIGNS = { "+": "+", "-": "−", "*": "×", "/": "÷" };
const CALCULATOR_KEYS = new Set([..."0123456789.+-*/=", "clear", "backspace"]);

function showCalculator() {
  calcDisplay.textContent = calcEntry === "Error" ? text("calcError") : calcEntry;
  calcExpression.textContent = calcOperator ? calcFirstNumber + " " + OPERATOR_SIGNS[calcOperator] : "";
}

function clearCalculator() {
  calcEntry = "0";
  calcFirstNumber = null;
  calcOperator = null;
  calcStartNewNumber = true;
  calcSecondNumberGiven = false;
}

// Adds a digit or the decimal point to the number on the screen.
function typeDigit(character) {
  if (calcStartNewNumber) {
    calcEntry = "0";
    calcStartNewNumber = false;
  }
  if (character === ".") {
    if (!calcEntry.includes(".")) {
      calcEntry += ".";
    }
  } else {
    calcEntry = calcEntry === "0" ? character : calcEntry + character;
  }
  calcSecondNumberGiven = true;
}

// Does the waiting operation and puts the answer on the screen.
function finishOperation() {
  const first = calcFirstNumber;
  const second = Number(calcEntry);
  let answer;
  if (calcOperator === "+") answer = first + second;
  if (calcOperator === "-") answer = first - second;
  if (calcOperator === "*") answer = first * second;
  if (calcOperator === "/") answer = first / second;

  calcFirstNumber = null;
  calcOperator = null;
  calcStartNewNumber = true;
  // Division by zero gives Infinity or NaN in JavaScript: show "Error" instead.
  // toPrecision(12) removes rounding noise such as 0.1 + 0.2 = 0.30000000000000004.
  calcEntry = Number.isFinite(answer) ? String(Number(answer.toPrecision(12))) : "Error";
}

function chooseOperator(operator) {
  if (calcOperator && calcSecondNumberGiven) {
    finishOperation(); // "2 + 3 +" first works out 2 + 3
  }
  if (calcEntry === "Error") {
    return;
  }
  calcFirstNumber = Number(calcEntry);
  calcOperator = operator;
  calcStartNewNumber = true;
  calcSecondNumberGiven = false;
}

// Removes the last typed character. A finished answer is not edited.
function backspace() {
  if (!calcStartNewNumber) {
    calcEntry = calcEntry.slice(0, -1) || "0";
  }
}

// key is one of CALCULATOR_KEYS
function pressCalculatorKey(key) {
  if ("+-*/".includes(key)) {
    chooseOperator(key);
  } else if (key === "=") {
    if (calcOperator) finishOperation();
  } else if (key === "clear") {
    clearCalculator();
  } else if (key === "backspace") {
    backspace();
  } else {
    typeDigit(key);
  }
  showCalculator();
}

// ---------- Calculator events ----------
calcKeys.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (button) {
    pressCalculatorKey(button.dataset.key);
  }
});

useResultButton.addEventListener("click", () => {
  calcEntry = String(convertedAmount);
  calcStartNewNumber = true;
  calcSecondNumberGiven = true;
  showCalculator();
});

// Keyboard: digits, ".", "+", "-", "*" or "x", "/", Enter or "=", Backspace, Escape or "c".
const KEYBOARD_NAMES = {
  Enter: "=", Backspace: "backspace", Escape: "clear", Delete: "clear",
  c: "clear", C: "clear", x: "*", X: "*", ",": "."
};

document.addEventListener("keydown", (event) => {
  const target = event.target;
  // Typing in the amount field or a dropdown belongs to the converter.
  if (target.matches("input, select") || event.ctrlKey || event.altKey || event.metaKey) {
    return;
  }
  // Enter on a focused button outside the keypad (Refresh, Swap) presses that button as usual.
  if (event.key === "Enter" && target.matches("button") && !calcKeys.contains(target)) {
    return;
  }
  const key = KEYBOARD_NAMES[event.key] || event.key;
  if (CALCULATOR_KEYS.has(key)) {
    event.preventDefault(); // e.g. stops "/" from opening the browser's quick search
    pressCalculatorKey(key);
  }
});

// ---------- Start ----------
// Language: the saved choice, or the browser's language if the app has it, or English.
const browserLanguage = navigator.language.slice(0, 2);
language = readCopy(STORAGE.language) || (TEXTS[browserLanguage] ? browserLanguage : "en");
languageSelect.value = language;
applyLanguage();
applyTheme(readCopy(STORAGE.theme) || "blue");
showMode("converter");

setInterval(showToday, 60 * 1000); // keeps the date right after midnight
setInterval(refreshRates, REFRESH_INTERVAL_MS);
refreshRates();

// ---------- Counter ----------
// Tells the site's own counter that the app was opened or installed (see netlify/functions/count.mjs).
// Only the word "open" or "install" is sent. Nothing is saved on the device.
// It does nothing when index.html is opened as a local file.
function countEvent(name) {
  if (location.protocol !== "file:") {
    fetch("/api/count?event=" + name, { method: "POST", keepalive: true }).catch(() => {});
  }
}

countEvent("open");
window.addEventListener("appinstalled", () => countEvent("install"));

// ---------- Installable app ----------
// On a website this lets the app be installed and opened with no internet (see sw.js).
// It does nothing when index.html is opened as a local file.
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js");
}

// Installed app window: open it narrow and tall, like the Windows calculator (first launch only).
if (window.matchMedia("(display-mode: standalone)").matches && !localStorage.getItem("windowSized")) {
  try { window.resizeTo(560, 900); localStorage.setItem("windowSized", "1"); } catch (e) { /* ignore */ }
}
