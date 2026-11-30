const express = require("express");
const router = express.Router();

const weatherService = require("../services/weatherService");
const { requireLogin } = require("../validations/authValidation");

// GET weather + sea details for the beach (the Open-Meteo calls themselves
// live in services/weatherService.js)
// url: /api/weather
router.get("/", requireLogin, async (req, res) => {
  try {
    const weather = await weatherService.getBeachConditions();

    res.json({
      success: true,
      weather,
    });
  } catch (err) {
    console.log("Weather API failed:");
    console.log(err.config?.url);
    console.log(err.message);
    console.log(err.response?.data);

    res.status(500).json({
      success: false,
      message: "Failed to get weather data",
    });
  }
});

module.exports = router;
