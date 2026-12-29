'use strict';

// Temperature and humidity from a file or a 1-Wire sensor. A value that isn't there is
// undefined, never 0: 0 °C is a real temperature, and automatic heating would act on it.

const NUMBER = /^\s*[-+]?\d+(\.\d*)?\s*$/;

const number = (text) => {
  const value = parseFloat(text);
  return Number.isFinite(value) ? value : undefined;
};

/** A file with just a number ({ plain }) or "key:value" lines ({ temperature, humidity, battery }). */
const parseReadingFile = (text) => {
  const lines = String(text ?? '').split(/\r?\n/);
  if (NUMBER.test(lines[0])) {return { plain: number(lines[0]) };}

  const found = {};
  for (const line of lines) {
    const [key, value] = line.split(':');
    if (['temperature', 'humidity', 'battery'].includes(key.trim())) {found[key.trim()] = number(value);}
  }
  return found;
};

/** The temperature in a 1-Wire "w1_slave" file, or undefined. */
const parseW1 = (text) => {
  const match = String(text ?? '').match(/t=(-?\d+)/);
  return match ? parseInt(match[1], 10) / 1000 : undefined;
};

module.exports = { parseReadingFile, parseW1 };
