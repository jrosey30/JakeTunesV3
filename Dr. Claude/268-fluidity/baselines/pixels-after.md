# Pixels: before vs after Step 1 (pixel-diff.py, any channel off by more than 2 of 255)

## Noise floor: the old build against itself (two runs of pages.mjs)
```
16 pictures, 0 differ
```

## Every primary page, old build vs Step 1 (15k)
```
01-home.png                              identical
02-made-for-you.png                      identical
03-songs.png                             identical
04-artists.png                           identical
05-albums.png                            identical
06-live-albums.png                       identical
07-genres.png                            identical
08-the-music-man.png                     identical
09-record-shop.png                       identical
10-downloads.png                         identical
11-archive.png                           identical
12-artist.png                            identical
13-album.png                             identical
14-ipod-rig.png                          identical
15-ipod-playlist-a.png                   identical
16-ipod-playlist-b.png                   identical

16 pictures, 0 differ
```

## The timing route's 13 screens, old build vs Step 1 (15k)
```
01-songs.png                             identical
02-recently-added.png                    identical
03-top-25.png                            identical
04-playlist.png                              1224 px differ (0.094%), box (216, 438, 223, 614)
05-artists.png                           identical
06-artist.png                            identical
07-album-from-artist.png                 identical
08-back-artist.png                              5 px differ (0.000%), box (1432, 463, 1436, 620)
09-back-artists.png                      identical
10-albums.png                            identical
11-album.png                             identical
12-back-albums.png                       identical
13-home.png                              identical

13 pictures, 2 differ
```

## The timing route's 13 screens, old build vs Step 1 (30k)
```
01-songs.png                             identical
02-recently-added.png                    identical
03-top-25.png                            identical
04-playlist.png                          identical
05-artists.png                           identical
06-artist.png                            identical
07-album-from-artist.png                 identical
08-back-artist.png                       identical
09-back-artists.png                      identical
10-albums.png                            identical
11-album.png                             identical
12-back-albums.png                       identical
13-home.png                              identical

13 pictures, 0 differ
```

## The timing route's 13 screens, old build vs Step 1 (50k)
```
01-songs.png                             identical
02-recently-added.png                    identical
03-top-25.png                            identical
04-playlist.png                          identical
05-artists.png                           identical
06-artist.png                            identical
07-album-from-artist.png                 identical
08-back-artist.png                              2 px differ (0.000%), box (1436, 352, 1437, 354)
09-back-artists.png                      identical
10-albums.png                            identical
11-album.png                             identical
12-back-albums.png                       identical
13-home.png                              identical

13 pictures, 1 differ
```

## The differences above are the scrollbar fading, not the change
Two runs of the SAME old build differ in the same strip of 04-playlist (the sidebar's overlay scrollbar, x 214-225, still fading when the picture was taken):
```
15k: 04-playlist.png                              1800 px differ (0.139%), box (214, 435, 225, 615)
30k: 04-playlist.png                              1789 px differ (0.138%), box (214, 350, 225, 531)
50k: 04-playlist.png                              1591 px differ (0.123%), box (214, 436, 224, 615)
```
The few pixels in 08-back-artist are at x 1432-1437, the main page's own overlay scrollbar.
