# Your first site

Save this as `index.html` in an empty folder. It's plain [A-Frame](https://aframe.io/docs/1.8.0/introduction/); the A-Worlds libraries aren't required.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Night garden</title>
    <script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
  </head>
  <body>
    <a-scene>
      <a-sky color="#162033"></a-sky>
      <a-plane rotation="-90 0 0" width="12" height="12" color="#275056"></a-plane>
      <a-torus position="0 1.4 -3" radius="1" radius-tubular="0.05" color="#7CFFD5"></a-torus>
    </a-scene>
  </body>
</html>
```

With Python 3 installed, run this from that folder:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [localhost:8000](http://localhost:8000/) on the same computer. Look for a mint ring above the ground. Drag to look around and use WASD to move. The ring is geometry, not a working portal. Change its color and refresh.

Next: [publish the site over HTTPS](hosting.md) to try it in a headset.
