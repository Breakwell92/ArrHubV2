// Some names are from LanguageParserFixture.cs in Radarr and Sonarr
// (src/NzbDrone.Core.Test/ParserTests). Copyright the Radarr and Sonarr contributors, GPL-3.0.
import { expect, it } from 'vitest';
import { parseLanguages } from './language.js';

it.each([
  ['Ukr/Eng | Sub Ukr/Eng', ['uk', 'en'], ['uk', 'en'], ['Ukr', 'Eng', 'Sub']],
  ['JPN AAC SUB ITA ENG', ['ja'], ['it', 'en'], ['JPN', 'SUB', 'ITA', 'ENG']],
  ['Eng-Subs Hindi', ['hi'], ['en'], ['Eng', 'Subs', 'Hindi']],
  ['Hindi ESub', ['hi'], ['en'], ['Hindi', 'ESub']],
  ['PLDUB', ['pl'], [], ['PLDUB']],
  ['Castellano DD 5.1 - Inglés DTS Subs', ['es', 'en'], [], ['Castellano', 'Inglés', 'Subs']],
  ['Eng-Spa(Latino)', ['en', 'es-419'], [], ['Eng', 'Spa', 'Latino']],
  ['国语配音+中文字幕', ['zh'], ['zh'], ['国语配音', '中文字幕']],
  ['Dual-Audio 1080p', [], [], ['Dual-Audio']],
  ['1080p | D, P2 | Studio', [], [], ['D, P2']],
  ['GERMAN WEB DL', ['de'], [], ['GERMAN']],
  ['GERMAN DL WEB', ['de'], [], ['GERMAN', 'DL']],
  // Words, and not codes.
  ['En.De.The.Cat.por.Germany', [], [], []],
  ['DTS-ES 5.1', [], [], []],
])('reads %s', (text, audioLanguages, subtitleLanguages, languageTokens) => {
  expect(parseLanguages(text)).toEqual({ audioLanguages, subtitleLanguages, languageTokens });
});
