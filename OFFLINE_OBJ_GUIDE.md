# Offline Frontend and OBJ Texture Guide

## Offline frontend libraries

The viewer and admin pages load frontend libraries from local npm packages served by the Express app:

- Three.js: `/vendor/three/build/three.module.js`
- Three.js addons: `/vendor/three/examples/jsm/`
- model-viewer: `/vendor/model-viewer/model-viewer.min.js`

Run the app with:

```powershell
npm install
npm start
```

Then open:

- Viewer: `http://localhost:8000/index.html`
- Admin: `http://localhost:8000/hotspot-admin.html`

The app no longer needs CDN access for Three.js, OBJLoader, MTLLoader, OrbitControls, or model-viewer.

## OBJ upload rules

For textured OBJ models, upload the full bundle together:

- exactly one `.obj`
- exactly one `.mtl`
- all texture images referenced by the MTL, usually `.jpg`, `.jpeg`, `.png`, or `.webp`

The backend stores the bundle in one folder under `models/`, rewrites MTL texture paths to local filenames when needed, and returns model metadata with:

- `src`
- `mtl`
- `resourcePath`
- `textures`

The admin saves those fields into `hotspots.json`; the viewer uses them to load MTL materials and texture maps before loading the OBJ mesh.

The admin upload panel validates OBJ bundles before upload. It checks that exactly one OBJ and one MTL are selected, reads the MTL in the browser, detects texture references such as `map_Kd`, and warns in Thai if any referenced texture file is missing from the selected files. After upload, the panel shows the saved OBJ path, MTL path, texture list, ready-to-save status, and a small OBJ preview when possible.

## Smoke tests

Basic JSON/project smoke test:

```powershell
npm test
```

Browser OBJ texture smoke test:

```powershell
npm run obj-browser-smoke
```

The browser smoke test starts the server on a test port, loads a local textured OBJ fixture, verifies local Three.js module imports, verifies OBJ/MTL/texture URLs, and confirms the OBJ mesh receives a material with a loaded texture map.

Backend OBJ upload API smoke test:

```powershell
npm run model-upload-smoke
```

This test uploads a valid OBJ + MTL + PNG bundle, verifies returned metadata and HTTP 200 asset URLs, then verifies that missing MTL and missing texture-reference uploads are rejected.
