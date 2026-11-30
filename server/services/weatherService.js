const axios = require("axios");

// the surf club's beach (Haifa coast) — every weather/sea reading is for here
const LATITUDE = 32.794;
const LONGITUDE = 34.9896;

// Open-Meteo is free and needs no API key, so nothing is read from .env
const WEATHER_BASE_URL = "https://api.open-meteo.com/v1/forecast";
const MARINE_BASE_URL = "https://marine-api.open-meteo.com/v1/marine";

// a function that gets the current weather at the beach from Open-Meteo:
// temperature (°C), rain (mm) and wind speed (km/h)
async function getCurrentWeather() {
  const url =
    `${WEATHER_BASE_URL}` +
    `?latitude=${LATITUDE}&longitude=${LONGITUDE}` +
    `&current=temperature_2m,rain,wind_speed_10m` +
    `&timezone=auto`;

  const response = await axios.get(url);
  return response.data.current;
}

// a function that gets the wave height (m) at the beach from Open-Meteo's
// marine API — the first hourly reading of today, or null if there is none
async function getWaveHeight() {
  const url =
    `${MARINE_BASE_URL}` +
    `?latitude=${LATITUDE}&longitude=${LONGITUDE}` +
    `&hourly=wave_height` +
    `&forecast_days=1` +
    `&timezone=auto`;

  const response = await axios.get(url);
  const waveHeights = response.data.hourly?.wave_height;

  return waveHeights && waveHeights.length > 0 ? waveHeights[0] : null;
}

// a function that returns today's weather + sea conditions in the shape the
// client's WeatherWidget uses. The weather call is required (it throws if it
// fails); the marine call is optional — if it fails, waveHeight is just null
// so the widget still shows temperature and wind.
async function getBeachConditions() {
  const current = await getCurrentWeather();

  let waveHeight = null;
  try {
    waveHeight = await getWaveHeight();
  } catch (marineErr) {
    console.log("Marine API failed:");
    console.log(marineErr.config?.url);
    console.log(marineErr.message);
    console.log(marineErr.response?.data);
  }

  return {
    temperature: current.temperature_2m,
    isRaining: current.rain > 0,
    rainAmount: current.rain,
    windSpeed: current.wind_speed_10m,
    waveHeight,
  };
}

module.exports = {
  getBeachConditions,
};
