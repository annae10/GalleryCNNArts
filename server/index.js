const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const cors = require('cors');
const NodeCache = require('node-cache');

const app = express();
const PORT = 3001;

//Create a cache with a lifetime of 10 minutes
const cache = new NodeCache({
  stdTTL: 600,   //lifetime in seconds
  checkperiod: 120,   //expired key verification period
  useClones: false   //do not clone objects to save memory
});

app.use(cors({
  origin: 'http://localhost:3000'
}));

const axiosInstance = axios.create({
  timeout: 10000,
  maxRedirects: 5,
  validateStatus: function (status) {
    return status >= 200 && status < 300; 
  },
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
    'Accept-Language': 'en-US,en;q=0.9,ru;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    'Connection': 'keep-alive',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Cache-Control': 'max-age=0',
    'sec-ch-ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"'
  }
});

const extractImages = ($) => {
  const images = [];

  const cards = $('li.card.container__item.container__item--type-media-image.container__item--type-section.container_grid-4__item.container_grid-4__item--type-section');
  
  cards.each((i, card) => {

    const img = $(card).find('div.container__item-media.container_grid-4__item-media img.image__dam-img');
    const headline = $(card).find('div.container__headline.container_grid-4__headline span.container__headline-text');
    
    let src = img.attr('src') || 
              img.attr('data-src') || 
              img.attr('data-srcset')?.split(',')[0]?.split(' ')[0] ||
              img.attr('srcset')?.split(',')[0]?.split(' ')[0];
    
    if (!src) return;
    
    if (src.startsWith('//')) {
      src = 'https:' + src;
    } else if (src.startsWith('/')) {
      src = 'https://edition.cnn.com' + src;
    }
    
    // Фильтруем мусорные изображения
    /*const blacklist = [
      'pixel', 'spacer', 'icon', 'logo', 'profile',
      '1x1', 'transparent', 'blank.gif', 'clear.gif',
      'data:image', 'analytics', 'tracking'
    ];
    
    const isBlacklisted = blacklist.some(item => 
      src.toLowerCase().includes(item)
    );
    
    if (isBlacklisted || src.length < 20) return;*/
    
    let articleUrl = null;
    const link = img.closest('a');
    if (link.length) {
      let href = link.attr('href');
      if (href) {
        if (href.startsWith('/')) {
          articleUrl = 'https://edition.cnn.com' + href;
        } else if (href.startsWith('http')) {
          articleUrl = href;
        }
      }
    }
    
    const title = headline.text().trim();
    
    if (title) { 
      images.push({
        src: src,
        title: title,
        articleUrl: articleUrl,
      });
      
      console.log("Added image:", src);
      console.log("Header:", title);
      console.log("Link:", articleUrl);
    }
  });
  
  return images;
};

app.get('/api/cnn-arts', async (req, res) => {

  const cacheKey = 'cnn-arts-data';

  const cachedData = cache.get(cacheKey);

  if(cachedData){
    console.log('Give data from cache(lifetime:', cache.getTtl(cacheKey) - Date.now(), 'ms left)');
    return res.json({
      success:true,
      fromCache:true,
      timestamp: new Date().toISOString(),
      cachedAt: cachedData.cachedAt,
      count: cachedData.count,
      images: cachedData.images
    });
  }

  console.log('Cache is empty, request page CNN Arts...');

  try {
    console.log('Request page CNN Arts...');
    
    let response;
    let attempts = 0;
    const maxAttempts = 3;
while (attempts < maxAttempts) {
      try {
        response = await axiosInstance.get('https://edition.cnn.com/style/arts', {
          headers: {
            ...axiosInstance.defaults.headers,
            // Change User-Agent at every attempt
            'User-Agent': [
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15',
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36'
            ][attempts]
          }
        });

        if (response.status === 200) {
          console.log(" Successful response after ${attempts + 1} attempt");
          break;
        }
      } catch (err) {
        console.log(" Attempt ${attempts + 1} failed:", err.message);
        attempts++;
        if (attempts === maxAttempts) {
          throw new Error('All attempts to get page failed');
        }
        
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    }

    if (!response || response.status !== 200) {
      throw new Error('Failed to get page');
    }

    // Loading HTML in cheerio with options
    const $ = cheerio.load(response.data, {
      normalizeWhitespace: true,
      decodeEntities: true
    });

    // Extract images
    const images = extractImages($);
    
    // Remove duplicates
    const uniqueImages = Array.from(
      new Map(images.map(img => [img.src, img])).values()
    );

    console.log(`Founded ${uniqueImages.length} unique images`);

    const responseData = {
      success: true,
      fromCache: false,
      timestamp: new Date().toISOString(),
      cachedAt: new Date().toISOString(),
      count: uniqueImages.length,
      images: uniqueImages.slice(0,50)
    };

    cache.set(cacheKey, responseData);
    console.log('Data saved to cache for 10 minutes');

    res.json(responseData);
    
    // Sending a response
    /*res.json({
      success: true,
      timestamp: new Date().toISOString(),
      count: uniqueImages.length,
      images: uniqueImages.slice(0, 50) // 50 images
    });*/

  } catch (error) {
    console.error('Error:', error.message);

    const staleCache = cache.get(cacheKey);
    if(staleCache){
      console.log('Error, send data from cache');
      return res.json({
        ...staleCache,
        fromCache: true,
        stale: true,
        error: 'Data from cache',
        timestamp: new Date().toISOString()
      });
    }
    
    // Sending error
    res.status(500).json({
      success: false,
      error: 'Failed loading data from CNN',
      details: error.message,
      hint: 'Try again later or check the site availability'
    });
  }
});

app.get('/api/cache/status', (req, res)=>{
  const stats = cache.getStats();
  const keys = cache.keys();
  const cacheInfo = {};

  keys.forEach(key => {
    cacheInfo[key] = {
      value: cache.get(key),
      ttl: cache.getTtl(key),
      timeLeft:cache.getTtl(key) ? (cache.getTtl(key) - Date.now()) / 1000 + ' seconds' : 'expired'
    };
  });

  res.json({
    success: true,
    stats: stats,
    keys: keys,
    cacheInfo: cacheInfo,
    memoryUsage: process.memoryUsage()
  });
});

app.get('/api/health', (req, res) => {
  const cacheStats = cache.getStats();
  res.json({
    status: 'ok',
    message: 'Server works',
    time: new Date().toISOString(),
    cache: {
      keys: cacheStats.keys,
      hits: cacheStats.hits,
      misses: cacheStats.misses,
      ksize: cacheStats.ksize,
      vsize: cacheStats.vsize
    }
  });
});

// Test endpoint for checking server operation
/*app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    message: 'Server works',
    time: new Date().toISOString()
  });
});*/

// Start server
app.listen(PORT, () => {
  console.log(
` Server starts 
 Available endpoints:
   - GET /api/health - check server
   - GET /api/cnn-arts - get images from CNN"`
  );
});