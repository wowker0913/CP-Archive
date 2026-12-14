'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const dataFile = path.join(root, 'data', 'site-data.js');
const context = { window: {} };
const errors = [];

function fail(where, message) {
  errors.push(`${where}: ${message}`);
}

function requiredString(value, where) {
  if (typeof value !== 'string' || !value.trim()) {
    fail(where, 'required non-empty text is missing');
    return false;
  }
  return true;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function checkUrl(value, where) {
  if (!requiredString(value, where)) return;
  if (value !== value.trim() || /\s/.test(value)) {
    fail(where, 'URL contains whitespace');
    return;
  }
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol)) fail(where, 'URL must use http or https');
  } catch {
    fail(where, 'invalid absolute URL');
  }
  if (/帖子完整链接|原始来源链接|外部视频链接|TODO|FIXME/i.test(value)) {
    fail(where, 'placeholder URL is not allowed');
  }
}

function checkLocalAsset(value, where) {
  if (!requiredString(value, where)) return;
  if (/^https?:\/\//i.test(value)) {
    fail(where, 'image asset must be a local project path');
    return;
  }
  const normalized = value.replaceAll('\\', '/');
  const target = path.resolve(root, normalized);
  const relative = path.relative(root, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    fail(where, 'local asset path escapes the project directory');
    return;
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) fail(where, `file not found: ${normalized}`);
}

function checkSources(event, where) {
  const sources = event.sources ?? event.source;
  const list = Array.isArray(sources) ? sources : sources == null ? [] : [sources];
  for (const [index, source] of list.entries()) {
    const item = typeof source === 'string' ? { url: source } : source;
    checkUrl(item?.url, `${where}.source[${index}]`);
  }
}

try {
  vm.runInNewContext(fs.readFileSync(dataFile, 'utf8'), context, { filename: dataFile, timeout: 1000 });
} catch (error) {
  console.error(`Could not load site data: ${error.message}`);
  process.exit(1);
}

const data = context.window.SITE_DATA;
if (!data || typeof data !== 'object') {
  console.error('window.SITE_DATA is missing or invalid');
  process.exit(1);
}
requiredString(data.site?.title, 'site.title');
requiredString(data.site?.tagline, 'site.tagline');

for (const [index, person] of (data.people ?? []).entries()) {
  const where = `people[${index}]`;
  requiredString(person.id, `${where}.id`);
  requiredString(person.name, `${where}.name`);
  checkLocalAsset(person.image, `${where}.image`);
  for (const field of ['links', 'fanPosts']) {
    for (const [linkIndex, link] of (person[field] ?? []).entries()) {
      checkUrl(link.url, `${where}.${field}[${linkIndex}].url`);
    }
  }
}

const timeline = [...(data.timelineLinks ?? []), ...(data.timelineImages ?? [])];
const sameDayIds = new Set();
for (const [index, event] of timeline.entries()) {
  const where = `timeline[${index}]`;
  requiredString(event.id, `${where}.id`);
  requiredString(event.title, `${where}.title`);
  requiredString(event.summary, `${where}.summary`);
  if (!validDate(event.date)) fail(`${where}.date`, `invalid ISO date: ${event.date}`);
  if (event.endDate != null && (!validDate(event.endDate) || event.endDate <= event.date)) {
    fail(`${where}.endDate`, 'must be a valid date later than date');
  }
  const key = `${event.date}|${event.id}`;
  if (sameDayIds.has(key)) fail(where, `duplicate event id on the same date: ${event.id}`);
  sameDayIds.add(key);
  const isImageEvent = (data.timelineImages ?? []).includes(event);
  if (!isImageEvent && !(event.sources?.length || event.source)) fail(where, 'Timeline link event needs a source URL');
  checkSources(event, where);
  if (isImageEvent) {
    if (!Array.isArray(event.images) || event.images.length === 0) fail(where, 'timeline image event needs at least one image');
    for (const [imageIndex, image] of (event.images ?? []).entries()) {
      const imageWhere = `${where}.images[${imageIndex}]`;
      checkLocalAsset(image.src, `${imageWhere}.src`);
      if (image.thumb) checkLocalAsset(image.thumb, `${imageWhere}.thumb`);
      requiredString(image.alt, `${imageWhere}.alt`);
      if (image.source) checkUrl(image.source, `${imageWhere}.source`);
    }
  }
}

for (const [index, work] of (data.fanWorks ?? []).entries()) {
  const where = `fanWorks[${index}]`;
  requiredString(work.title, `${where}.title`);
  checkUrl(work.url, `${where}.url`);
}

const momentIds = new Set();
for (const [index, item] of (data.moments ?? []).entries()) {
  const where = `moments[${index}]`;
  requiredString(item.id, `${where}.id`);
  if (momentIds.has(item.id)) fail(where, `duplicate id: ${item.id}`);
  momentIds.add(item.id);
  checkLocalAsset(item.thumbnail, `${where}.thumbnail`);
  if (item.type === 'video') checkUrl(item.link, `${where}.link`);
  else checkLocalAsset(item.media, `${where}.media`);
  if (item.date != null && !validDate(item.date)) fail(`${where}.date`, `invalid ISO date: ${item.date}`);
  if (!item.date && !/^\d{4}$/.test(String(item.year ?? ''))) fail(where, 'date or four-digit year is required');
}

if (errors.length) {
  console.error(`Site data validation failed with ${errors.length} issue(s):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log(`Site data validation passed: ${data.people.length} people, ${timeline.length} Timeline events, ${data.fanWorks.length} fanworks, ${data.moments.length} Moments.`);
  console.log('Checked required fields, ISO dates, same-day event IDs, URL syntax, and local image paths. No network requests were made.');
}