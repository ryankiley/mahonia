// What our place search answered for some trails' names, read off Photon (limit 8, no bias)
// through readPhoton on 2026-12-20: the first is often a street of the same name somewhere else.

import type { PlaceHit } from "~~/shared/places";

const hit = (name: string, detail: string, lat: number, lon: number): PlaceHit => ({ name, detail, lat, lon });

export const PHOTON: Record<string, PlaceHit[]> = {
  "Lost Coast Trail": [
    hit("Lost Coast Trail", "California, United States", 40.17805, -124.24038),
    hit("Impassable at high tide - Lost Coast Trail", "Cliff · California, United States", 40.21722, -124.30971),
  ],
  "Tour du Mont Blanc": [
    hit("Tour du Mont-Blanc", "Saint-Gervais-les-Bains, Auvergne-Rhône-Alpes, France", 45.86872, 6.76103),
    hit("tour du mont-blanc", "Les Contamines-Montjoie, Auvergne-Rhône-Alpes, France", 45.79158, 6.71616),
    hit("Tour du Mont Blanc (TMB)", "Bourg-Saint-Maurice, Auvergne-Rhône-Alpes, France", 45.69634, 6.7333),
    hit("Tour du Mont Blanc bus stop 1", "Bourg-Saint-Maurice, Auvergne-Rhône-Alpes, France", 45.73476, 6.77365),
    hit("Aiguille du Tour", "Peak · Chamonix-Mont-Blanc, Auvergne-Rhône-Alpes, France", 45.99453, 7.01001),
    hit("Glacier du Tour", "Glacier · Chamonix-Mont-Blanc, Auvergne-Rhône-Alpes, France", 45.98314, 7.00048),
  ],
  "West Highland Way": [
    hit("West Highland Way", "Auchtertyre, Alba / Scotland, United Kingdom", 56.42285, -4.6782),
    hit("West Highland Way alternative", "Glen Nevis, Alba / Scotland, United Kingdom", 56.81008, -5.0819),
    hit("West Highland Way - Slighe Taobh an Iar na Gàidhealtachd", "Alba / Scotland, United Kingdom", 56.4785, -4.72003),
    hit("West Highland Glen Way", "Jacksonville, Florida, United States", 30.28409, -81.47416),
  ],
  "Timberline Trail": [
    hit("Timberline Trail", "Minnetonka, Minnesota, United States", 44.96542, -93.42262),
    hit("Timberline Trail", "Mayfield, Ohio, United States", 41.55078, -81.43069),
    hit("Timberline Trail", "Mitchell Township, Michigan, United States", 44.68741, -83.72257),
    hit("Timberline Trail", "Ruidoso, New Mexico, United States", 33.36882, -105.64891),
    hit("Timberline Trail", "North Frankfort Township, Nebraska, United States", 42.83373, -97.51745),
    hit("Timberline Trail", "Thornbury Township, Pennsylvania, United States", 39.91331, -75.5573),
  ],
  "Wonderland Trail": [
    hit("Wonderland Trail", "Colorado Springs, Colorado, United States", 38.93406, -104.6691),
    hit("Wonderland Trail", "North Carolina, United States", 35.42938, -83.3032),
    hit("Wonderland Trail", "Texas, United States", 29.65575, -98.16125),
    hit("Wonderland Trail", "Dallas, Texas, United States", 32.89921, -96.84481),
    hit("Wonderland Trail", "Blowing Rock, North Carolina, United States", 36.13173, -81.68803),
    hit("Wonderland Trail", "Jenner Township, Pennsylvania, United States", 40.17221, -79.13409),
  ],
  "John Muir Trail": [
    hit("John Muir Trail", "Colorado Springs, Colorado, United States", 38.92728, -104.66124),
    hit("John Muir Trail", "New Mexico, United States", 32.2966, -106.62932),
    hit("John Muir Trail", "Leander, Texas, United States", 30.55959, -97.85317),
    hit("John Muir Trail", "Curry Village, California, United States", 37.72664, -119.55823),
    hit("John Muir Trail", "California, United States", 37.72256, -119.54965),
    hit("John Muir Trail", "Tuolumne Meadows, California, United States", 37.87037, -119.34948),
  ],
  "Pacific Crest Trail": [
    hit("Pacific Crest Trail", "Cajon, California, United States", 34.30482, -117.46581),
    hit("Pacific Crest Trail", "Texas, United States", 31.08807, -97.94129),
    hit("Pacific Crest Trail", "Hesperia, California, United States", 34.31421, -117.265),
    hit("Pacific Crest Trail", "California, United States", 34.30663, -117.31296),
    hit("Pacific Crest Trail", "Cottleville, Missouri, United States", 38.74135, -90.66442),
    hit("Pacific Crest Trail", "Warner Springs, California, United States", 33.28566, -116.65463),
  ],
  // a list's title, searched for want of a trail's name
  "Summer gear list": [
    hit("Summer Drive", "Junction City, Kansas, United States", 39.01028, -96.87073),
    hit("Lifting Gear Hire", "Aberdeen, Alba / Scotland, United Kingdom", 57.21613, -2.19732),
    hit("Summer Street Park", "Park · Lisbon, Maine, United States", 43.99685, -70.04803),
    hit("AP Lifting Gear", "Sheffield, England, United Kingdom", 53.41415, -1.49812),
    hit("Lifting Gear Hire", "Rental · Appleton, Wisconsin, United States", 44.2894, -88.36036),
    hit("Lifting Gear & Safety", "Bristol, England, United Kingdom", 51.44843, -2.56982),
  ],
};
