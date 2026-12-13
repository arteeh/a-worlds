/* Orbital Fitting Room — minimalist A-Frame 1.8.0 solo mirror & portal example. */
(() => {
	"use strict";

	const THREE = AFRAME.THREE;

	const FLOOR_RADIUS = 8.0;
	const WALK_RADIUS = 7.35;
	const PORTAL_RADIUS = 6.75;
	const MIRROR_Z = -2.1;
	const MIRROR_HALF_W = 1.04;
	const MIRROR_HALF_D = 0.34;

	/* ---------- rig & portal spatial constraints ---------- */

	function constrainRig(from, to) {
		const out = to ? to.clone() : new THREE.Vector3();
		if (!Number.isFinite(out.x) || !Number.isFinite(out.z)) {
			return from ? from.clone() : new THREE.Vector3(0, 0, 1.9);
		}
		out.y = 0;

		// Keep the visitor inside the circular inlaid deck.
		const r = Math.hypot(out.x, out.z);
		if (r > WALK_RADIUS) {
			const k = WALK_RADIUS / r;
			out.x *= k;
			out.z *= k;
		}

		// Keep a soft collision margin around the mirror plinth while allowing a full walkaround.
		const dz = out.z - MIRROR_Z;
		if (Math.abs(out.x) < MIRROR_HALF_W && Math.abs(dz) < MIRROR_HALF_D) {
			const penX = MIRROR_HALF_W - Math.abs(out.x);
			const penZ = MIRROR_HALF_D - Math.abs(dz);
			if (penX < penZ) {
				const sx = out.x === 0 ? (from && from.x < 0 ? -1 : 1) : Math.sign(out.x);
				out.x = sx * MIRROR_HALF_W;
			} else {
				const sz = dz === 0 ? (from && from.z < MIRROR_Z ? -1 : 1) : Math.sign(dz);
				out.z = MIRROR_Z + sz * MIRROR_HALF_D;
			}
		}

		return out;
	}

	function validatePortal(point) {
		if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
			return false;
		}
		if (Math.abs(point.y) > 0.35) return false;
		if (Math.hypot(point.x, point.z) > PORTAL_RADIUS) return false;

		// Keep portals clear of the mirror monument and immediate standing lane right in front of it.
		const dz = point.z - MIRROR_Z;
		if (Math.abs(point.x) < 1.45 && dz > -0.85 && dz < 1.05) return false;

		return true;
	}

	window.soloRoom = {
		FLOOR_RADIUS,
		WALK_RADIUS,
		PORTAL_RADIUS,
		constrainRig,
		validatePortal,
	};

	/* ---------- scene hook binding ---------- */

	AFRAME.registerComponent("solo-room", {
		init() {
			this.bindHooks = this.bindHooks.bind(this);
			this.el.addEventListener("loaded", this.bindHooks);
			this.el.addEventListener("componentinitialized", this.bindHooks);
			const rig = document.getElementById("rig");
			if (rig) rig.addEventListener("componentinitialized", this.bindHooks);
			this.bindHooks();
		},
		bindHooks() {
			const rig = document.getElementById("rig");
			const controls = rig && rig.components["aw-controls"];
			if (controls && controls.constrain !== constrainRig) {
				controls.constrain = constrainRig;
			}
			const portals = this.el.components["aw-portals"];
			if (portals && portals.validate !== validatePortal) {
				portals.validate = validatePortal;
			}
		},
		remove() {
			this.el.removeEventListener("loaded", this.bindHooks);
			this.el.removeEventListener("componentinitialized", this.bindHooks);
			const rig = document.getElementById("rig");
			if (rig) rig.removeEventListener("componentinitialized", this.bindHooks);
		},
	});

	/* ---------- circular raised inlaid floor & sparse typography ---------- */

	function createFloorTypographyTexture() {
		const size = 2048;
		const canvas = document.createElement("canvas");
		canvas.width = size;
		canvas.height = size;
		const ctx = canvas.getContext("2d");
		const cx = size / 2;
		const cy = size / 2;
		const pxPerMeter = (size / 2) / FLOOR_RADIUS;

		ctx.clearRect(0, 0, size, size);

		// Draw wide-tracked characters along a concentric inlay arc.
		function drawArcText(text, radiusMeters, centerAngleRad, letterSpacingRad, font, color, invert) {
			ctx.save();
			ctx.font = font;
			ctx.fillStyle = color;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			const r = radiusMeters * pxPerMeter;
			const chars = [...text];
			const total = (chars.length - 1) * letterSpacingRad;
			for (let i = 0; i < chars.length; i++) {
				const a = invert
					? centerAngleRad + total / 2 - i * letterSpacingRad
					: centerAngleRad - total / 2 + i * letterSpacingRad;
				ctx.save();
				ctx.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
				ctx.rotate(invert ? a - Math.PI / 2 : a + Math.PI / 2);
				ctx.fillText(chars[i], 0, 0);
				ctx.restore();
			}
			ctx.restore();
		}

		// Calm inlaid title arcing across the inner gallery ring right in front of the mirror.
		drawArcText(
			"ORBITAL  FITTING  ROOM",
			1.42,
			-Math.PI / 2,
			0.068,
			"300 22px system-ui, -apple-system, 'Segoe UI', sans-serif",
			"rgba(242, 198, 140, 0.56)",
			false
		);

		// Quiet secondary inscription on the mid deck arc to the viewer's right.
		drawArcText(
			"A-WORLDS  ·  SOLO",
			3.62,
			-Math.PI * 0.24,
			0.028,
			"300 20px system-ui, -apple-system, 'Segoe UI', sans-serif",
			"rgba(190, 212, 245, 0.36)",
			false
		);

		// Sparse orbital compass degree markers along the outer portal boundary ring.
		const bearings = [
			{ label: "00°", angle: -Math.PI / 2 },
			{ label: "90°", angle: 0 },
			{ label: "180°", angle: Math.PI / 2 },
			{ label: "270°", angle: Math.PI },
		];
		ctx.font = "400 22px ui-monospace, 'SFMono-Regular', Menlo, monospace";
		ctx.fillStyle = "rgba(242, 196, 138, 0.40)";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		for (const b of bearings) {
			const r = 7.22 * pxPerMeter;
			ctx.save();
			ctx.translate(cx + Math.cos(b.angle) * r, cy + Math.sin(b.angle) * r);
			ctx.rotate(b.angle + Math.PI / 2);
			ctx.fillText(b.label, 0, 0);
			ctx.restore();
		}

		const tex = new THREE.CanvasTexture(canvas);
		tex.colorSpace = THREE.SRGBColorSpace;
		tex.anisotropy = 8;
		return tex;
	}

	AFRAME.registerComponent("solo-floor", {
		init() {
			const g = this.el.object3D;

			// Top inlaid stone surface (raycastable via .aw-hit on #floor).
			this.floorMat = new THREE.ShaderMaterial({
				uniforms: {
					time: { value: 0 },
				},
				vertexShader: `
					varying vec2 vPos;
					void main() {
						vec4 wp = modelMatrix * vec4(position, 1.0);
						vPos = wp.xz;
						gl_Position = projectionMatrix * viewMatrix * wp;
					}`,
				fragmentShader: `
					uniform float time;
					varying vec2 vPos;
					const float R = ${FLOOR_RADIUS.toFixed(1)};

					float ringLine(float r, float target, float halfW) {
						return 1.0 - smoothstep(halfW * 0.35, halfW, abs(r - target));
					}

					void main() {
						float r = length(vPos);
						float a = atan(vPos.y, vPos.x);

						// Deep velvety night-slate stone with subtle radial architectural banding.
						vec3 innerStone = vec3(0.068, 0.095, 0.162);
						vec3 outerStone = vec3(0.036, 0.052, 0.096);
						vec3 col = mix(innerStone, outerStone, smoothstep(0.0, R, r));

						// Subtle concentric stone slab tone step.
						float slab = smoothstep(3.84, 3.87, r) * 0.012 - smoothstep(6.74, 6.77, r) * 0.014;
						col += vec3(slab, slab * 1.1, slab * 1.35);

						// Fine brushed stone grain.
						float grain = fract(sin(dot(floor(vPos * 42.0), vec2(12.9898, 78.233))) * 43758.5453);
						col += (grain - 0.5) * 0.008;

						// Warm amber metallic concentric inlays.
						float r1 = ringLine(r, 1.65, 0.015);
						float r2 = ringLine(r, 3.85, 0.020);
						float r3 = ringLine(r, ${PORTAL_RADIUS.toFixed(2)}, 0.022);
						float r4 = ringLine(r, 7.86, 0.042);

						// 12 delicate radial hairlines between the mid and outer rings.
						float sector = 6.2831853 / 12.0;
						float sp = abs(fract(a / sector + 0.5) - 0.5) * sector * r;
						float spokeMask = smoothstep(1.65, 1.85, r) * (1.0 - smoothstep(7.72, 7.82, r));
						float spoke = (1.0 - smoothstep(0.005, 0.014, sp)) * spokeMask;

						vec3 warmAmber = vec3(0.95, 0.72, 0.44);
						vec3 softBlue = vec3(0.42, 0.62, 0.92);

						float breath = 0.92 + 0.08 * sin(time * 0.55);
						col += warmAmber * (r1 * 0.30 + r2 * 0.38 + r3 * 0.28 + r4 * 0.58) * breath;
						col += mix(softBlue, warmAmber, 0.45) * spoke * 0.11;

						// Warm gallery floor reflection pool in front of the mirror.
						vec2 mirrorPool = vPos - vec2(0.0, -0.85);
						float pool = exp(-dot(mirrorPool, mirrorPool) / 5.2);
						col += warmAmber * pool * 0.14;

						// Cool eclipsed-planet horizon sheen near the outer edge.
						float edgeGlow = smoothstep(R - 1.1, R, r);
						float horizonSide = smoothstep(-0.3, 0.9, dot(normalize(vPos + vec2(0.0001)), normalize(vec2(-0.38, -0.92))));
						col += mix(softBlue, warmAmber, 0.28 * horizonSide) * edgeGlow * 0.15;

						gl_FragColor = vec4(col, 1.0);
					}`,
			});
			const disc = new THREE.Mesh(new THREE.CircleGeometry(FLOOR_RADIUS, 160), this.floorMat);
			disc.rotation.x = -Math.PI / 2;
			g.add(disc);

			// Crisp inlaid typography layer flush on the floor (ignored by raycaster).
			const typoMat = new THREE.MeshBasicMaterial({
				map: createFloorTypographyTexture(),
				transparent: true,
				depthWrite: false,
				polygonOffset: true,
				polygonOffsetFactor: -1,
			});
			const typoDisc = new THREE.Mesh(new THREE.CircleGeometry(FLOOR_RADIUS, 96), typoMat);
			typoDisc.rotation.x = -Math.PI / 2;
			typoDisc.position.y = 0.004;
			typoDisc.raycast = () => {};
			g.add(typoDisc);

			// Raised architectural deck side wall & stepped orbital underside plinth.
			const slateMetal = new THREE.MeshStandardMaterial({
				color: "#151d30",
				metalness: 0.55,
				roughness: 0.42,
			});
			const bronzeMat = new THREE.MeshStandardMaterial({
				color: "#8a6844",
				metalness: 0.72,
				roughness: 0.34,
			});

			const upperSide = new THREE.Mesh(
				new THREE.CylinderGeometry(FLOOR_RADIUS, FLOOR_RADIUS - 0.12, 0.36, 160, 1, false),
				slateMetal
			);
			upperSide.position.y = -0.185;
			upperSide.raycast = () => {};
			g.add(upperSide);

			const lowerCollar = new THREE.Mesh(
				new THREE.CylinderGeometry(FLOOR_RADIUS - 0.35, FLOOR_RADIUS - 1.25, 0.52, 128, 1, false),
				new THREE.MeshStandardMaterial({ color: "#0b1120", metalness: 0.35, roughness: 0.65 })
			);
			lowerCollar.position.y = -0.62;
			lowerCollar.raycast = () => {};
			g.add(lowerCollar);

			// Brushed bronze cornice ring & clean outer warm-amber architectural rim.
			const cornice = new THREE.Mesh(new THREE.TorusGeometry(FLOOR_RADIUS + 0.015, 0.028, 12, 192), bronzeMat);
			cornice.rotation.x = Math.PI / 2;
			cornice.position.y = -0.012;
			cornice.raycast = () => {};
			g.add(cornice);

			const amberStrip = new THREE.Mesh(
				new THREE.TorusGeometry(FLOOR_RADIUS + 0.012, 0.012, 8, 192),
				new THREE.MeshBasicMaterial({ color: "#f2b872" })
			);
			amberStrip.rotation.x = Math.PI / 2;
			amberStrip.position.y = -0.068;
			amberStrip.raycast = () => {};
			g.add(amberStrip);
		},
		tick(t) {
			if (this.floorMat) {
				this.floorMat.uniforms.time.value = t * 0.001;
			}
		},
	});

	/* ---------- minimalist mirror surround, plinth & sparse typographic plate ---------- */

	function createPlinthPlateTexture() {
		const canvas = document.createElement("canvas");
		canvas.width = 1024;
		canvas.height = 128;
		const ctx = canvas.getContext("2d");

		ctx.fillStyle = "#101829";
		ctx.fillRect(0, 0, canvas.width, canvas.height);

		ctx.strokeStyle = "rgba(242, 184, 114, 0.45)";
		ctx.lineWidth = 3;
		ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

		ctx.fillStyle = "rgba(246, 218, 180, 0.90)";
		ctx.font = "400 32px system-ui, -apple-system, 'Segoe UI', sans-serif";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText("S O L O    ·    W A S D    ·    M   M E N U", canvas.width / 2, canvas.height / 2 + 1);

		const tex = new THREE.CanvasTexture(canvas);
		tex.colorSpace = THREE.SRGBColorSpace;
		tex.anisotropy = 4;
		return tex;
	}

	AFRAME.registerComponent("solo-mirror-frame", {
		schema: {
			width: { default: 1.5 },
			height: { default: 2.3 },
		},
		init() {
			const g = this.el.object3D;
			const w = this.data.width;
			const h = this.data.height;
			const plinthH = 0.06;
			const frameT = 0.045;
			const frameD = 0.085;

			const bronze = new THREE.MeshStandardMaterial({
				color: "#9a7650",
				metalness: 0.74,
				roughness: 0.3,
			});
			const darkSlate = new THREE.MeshStandardMaterial({
				color: "#121a2c",
				metalness: 0.38,
				roughness: 0.52,
			});
			const warmGlow = new THREE.MeshBasicMaterial({
				color: "#f5c586",
			});

			// Grounded low architectural plinth.
			const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.44, plinthH, 0.34), darkSlate);
			plinth.position.set(0, plinthH / 2, 0.01);
			g.add(plinth);

			const plinthTrim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.45, 0.008, 0.012), bronze);
			plinthTrim.position.set(0, plinthH + 0.002, 0.18);
			g.add(plinthTrim);

			// Minimalist typographic plate inset cleanly on the front face of the plinth.
			const plate = new THREE.Mesh(
				new THREE.PlaneGeometry(0.68, 0.082),
				new THREE.MeshBasicMaterial({ map: createPlinthPlateTexture() })
			);
			plate.position.set(0, plinthH * 0.5, 0.184);
			plate.rotation.x = -0.22;
			g.add(plate);

			// Left & right slim bronze jambs + top lintel surrounding the mirror aperture.
			const jambGeo = new THREE.BoxGeometry(frameT, h + frameT, frameD);
			const leftJamb = new THREE.Mesh(jambGeo, bronze);
			leftJamb.position.set(-(w / 2 + frameT / 2), plinthH + (h + frameT) / 2, -0.01);
			g.add(leftJamb);

			const rightJamb = new THREE.Mesh(jambGeo, bronze);
			rightJamb.position.set(w / 2 + frameT / 2, plinthH + (h + frameT) / 2, -0.01);
			g.add(rightJamb);

			const lintel = new THREE.Mesh(new THREE.BoxGeometry(w + frameT * 2, frameT, frameD), bronze);
			lintel.position.set(0, plinthH + h + frameT / 2, -0.01);
			g.add(lintel);

			// Warm amber recessed reveal edge lights flanking the mirror.
			const stripGeo = new THREE.BoxGeometry(0.008, h - 0.06, 0.008);
			const leftStrip = new THREE.Mesh(stripGeo, warmGlow);
			leftStrip.position.set(-(w / 2 + 0.004), plinthH + h / 2, 0.026);
			g.add(leftStrip);

			const rightStrip = new THREE.Mesh(stripGeo, warmGlow);
			rightStrip.position.set(w / 2 + 0.004, plinthH + h / 2, 0.026);
			g.add(rightStrip);

			// Sculptural satin monolith back behind the aw-mirror plane (keeps walkaround crisp).
			const backing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, h + 0.02, 0.036), darkSlate);
			backing.position.set(0, plinthH + h / 2, -0.036);
			g.add(backing);

			const rearHairline = new THREE.Mesh(new THREE.BoxGeometry(0.008, h * 0.72, 0.004), bronze);
			rearHairline.position.set(0, plinthH + h / 2, -0.056);
			g.add(rearHairline);

			// Subtle smoked-obsidian interior plane seated cleanly behind aw-mirror (z = -2.09).
			const fallbackGlass = new THREE.Mesh(
				new THREE.PlaneGeometry(w, h),
				new THREE.ShaderMaterial({
					vertexShader: `
						varying vec2 vUv;
						void main() {
							vUv = uv;
							gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
						}`,
					fragmentShader: `
						varying vec2 vUv;
						void main() {
							vec3 bottom = vec3(0.042, 0.062, 0.112);
							vec3 top = vec3(0.068, 0.102, 0.178);
							vec3 col = mix(bottom, top, vUv.y);
							// Soft diagonal architectural glass sheen.
							float sheen = exp(-pow((vUv.x * 0.7 + vUv.y * 0.45 - 0.58) * 4.5, 2.0));
							col += vec3(0.28, 0.36, 0.52) * sheen * 0.16;
							// Subtle warm reflection kiss along the side reveals.
							float edge = pow(abs(vUv.x - 0.5) * 2.0, 5.0);
							col += vec3(0.95, 0.72, 0.44) * edge * 0.14;
							gl_FragColor = vec4(col, 1.0);
						}`,
				})
			);
			fallbackGlass.position.set(0, plinthH + h / 2, -0.014);
			g.add(fallbackGlass);
		},
	});
})();
