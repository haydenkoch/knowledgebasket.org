<script lang="ts">
	import { onDestroy } from 'svelte';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import { Button } from '$lib/components/ui/button/index.js';

	type MapPoint = {
		lat: number;
		lng: number;
		label?: string;
		address?: string;
	};

	const VIEW = { zoom: 6, pitch: 24, bearing: -10 };

	const geocodeCache = new Map<string, { lat: number; lng: number } | null>();

	function isFiniteNumber(value: number | null | undefined): value is number {
		return typeof value === 'number' && Number.isFinite(value);
	}

	let {
		lat = null,
		lng = null,
		label,
		address,
		searchText,
		token,
		accent = 'var(--teal)',
		height = 220,
		secondaryActionHref
	}: {
		lat?: number | null;
		lng?: number | null;
		label?: string;
		address?: string;
		searchText?: string;
		token?: string | null;
		accent?: string;
		height?: number;
		secondaryActionHref?: string;
	} = $props();

	let container: HTMLDivElement | undefined = $state();
	let mapboxgl: typeof import('mapbox-gl').default | null = null;
	let mapInstance: import('mapbox-gl').Map | null = null;
	let marker: import('mapbox-gl').Marker | null = null;
	let loadError = $state(false);
	let nearby = $state(false);
	let resolvedCoords = $state<{ lat: number; lng: number } | null>(null);
	let resolvingLocation = $state(false);
	let requestVersion = 0;

	function normalizedSearchText(): string {
		return searchText?.trim() || address?.trim() || label?.trim() || '';
	}

	const primaryPoint = $derived.by((): MapPoint | null => {
		const activeLat = isFiniteNumber(lat) ? lat : resolvedCoords?.lat;
		const activeLng = isFiniteNumber(lng) ? lng : resolvedCoords?.lng;
		if (!isFiniteNumber(activeLat) || !isFiniteNumber(activeLng)) return null;
		return { lat: activeLat, lng: activeLng, label, address };
	});
	const hasMap = $derived(Boolean(token && primaryPoint));
	const isLoading = $derived(Boolean(token && resolvingLocation && !primaryPoint && !loadError));
	const resolvedLabel = $derived(primaryPoint?.label?.trim() || label?.trim() || 'Location');
	const resolvedAddress = $derived.by(() => {
		const value = primaryPoint?.address?.trim() || address?.trim() || null;
		return value === resolvedLabel ? null : value;
	});
	const secondaryActionExternal = $derived(Boolean(secondaryActionHref?.match(/^https?:\/\//i)));
	const directionsUrl = $derived.by(() => {
		if (primaryPoint) {
			return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${primaryPoint.lat},${primaryPoint.lng}`)}`;
		}
		const query = normalizedSearchText();
		if (!query) return '';
		return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
	});

	async function geocodeQuery(query: string): Promise<{ lat: number; lng: number } | null> {
		if (geocodeCache.has(query)) {
			return geocodeCache.get(query) ?? null;
		}
		if (!token) return null;

		const endpoint = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?access_token=${encodeURIComponent(token)}&limit=1&autocomplete=false&types=address,poi,place,locality,neighborhood,postcode`;
		const response = await fetch(endpoint);
		if (!response.ok) throw new Error(`Geocoding failed with ${response.status}`);

		const data = (await response.json()) as {
			features?: Array<{ center?: [number, number] }>;
		};
		const center = data.features?.[0]?.center;
		const result =
			Array.isArray(center) &&
			center.length === 2 &&
			Number.isFinite(center[0]) &&
			Number.isFinite(center[1])
				? { lng: center[0], lat: center[1] }
				: null;
		geocodeCache.set(query, result);
		return result;
	}

	async function ensureResolvedCoordinates() {
		if (isFiniteNumber(lat) && isFiniteNumber(lng)) {
			resolvingLocation = false;
			resolvedCoords = null;
			return;
		}

		const query = normalizedSearchText();
		if (!token || !query) {
			resolvingLocation = false;
			return;
		}

		const currentVersion = ++requestVersion;
		resolvingLocation = true;

		try {
			const coords = await geocodeQuery(query);
			if (currentVersion !== requestVersion) return;
			resolvedCoords = coords;
		} catch (error) {
			if (currentVersion !== requestVersion) return;
			console.error('[LocationMap] failed to geocode location', error);
			resolvedCoords = null;
		} finally {
			if (currentVersion === requestVersion) resolvingLocation = false;
		}
	}

	function buildMarkerElement() {
		const markerEl = document.createElement('div');
		markerEl.className = 'coil-map-marker';
		markerEl.style.setProperty('--coil-marker-accent', accent);

		const pin = document.createElement('span');
		pin.className = 'coil-map-marker-pin';
		const core = document.createElement('span');
		core.className = 'coil-map-marker-core';
		pin.appendChild(core);
		markerEl.append(pin);
		return markerEl;
	}

	function paintMap() {
		if (!mapInstance || !mapboxgl || !primaryPoint) return;
		mapInstance.jumpTo({ center: [primaryPoint.lng, primaryPoint.lat], ...VIEW });
		marker?.remove();
		marker = new mapboxgl.Marker({ element: buildMarkerElement(), anchor: 'bottom' })
			.setLngLat([primaryPoint.lng, primaryPoint.lat])
			.addTo(mapInstance);
		mapInstance.resize();
	}

	async function ensureMap() {
		if (!nearby || !container || !token || !primaryPoint) return;

		try {
			if (!mapboxgl) {
				const [mapboxModule] = await Promise.all([
					import('mapbox-gl'),
					import('mapbox-gl/dist/mapbox-gl.css')
				]);
				mapboxgl = mapboxModule.default;
				mapboxgl.accessToken = token;
			}

			if (!mapInstance) {
				mapInstance = new mapboxgl.Map({
					container,
					style: 'mapbox://styles/mapbox/standard',
					center: [primaryPoint.lng, primaryPoint.lat],
					...VIEW,
					attributionControl: false,
					cooperativeGestures: true,
					antialias: true
				});

				mapInstance.scrollZoom.disable();
				mapInstance.dragRotate.disable();
				mapInstance.touchZoomRotate.disableRotation();
				mapInstance.keyboard.disable();
				mapInstance.addControl(
					new mapboxgl.NavigationControl({ showCompass: false, visualizePitch: false }),
					'top-right'
				);
				mapInstance.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right');
				mapInstance.on('load', paintMap);
				mapInstance.on('style.load', paintMap);
				return;
			}

			paintMap();
		} catch (err) {
			console.error('[LocationMap] failed to load mapbox-gl', err);
			loadError = true;
		}
	}

	// The map library is large and the map sits far down on a phone, so it waits until the reader
	// is close. The address and the directions link are there from the start.
	$effect(() => {
		if (nearby || !container) return;
		if (!('IntersectionObserver' in window)) {
			nearby = true;
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) nearby = true;
			},
			{ rootMargin: '600px' }
		);
		observer.observe(container);
		return () => observer.disconnect();
	});

	$effect(() => {
		void token;
		void accent;
		void lat;
		void lng;
		void label;
		void address;
		void searchText;
		void container;
		void nearby;
		void ensureResolvedCoordinates().then(() => ensureMap());
	});

	onDestroy(() => {
		marker?.remove();
		mapInstance?.remove();
		mapInstance = null;
	});
</script>

<div class="coil-map" style="--coil-map-height: {height}px; --coil-map-accent: {accent}">
	{#if hasMap && !loadError}
		<div class="coil-map-canvas" bind:this={container}></div>
	{:else if isLoading}
		<div class="coil-map-canvas coil-map-loading" role="status">
			<LoaderCircle class="size-4 animate-spin" /> Loading map
		</div>
	{/if}

	<div class="coil-map-meta">
		<div>
			{#if secondaryActionHref}
				<p class="coil-map-title">
					<a
						class="kb-text-link"
						href={secondaryActionHref}
						target={secondaryActionExternal ? '_blank' : undefined}
						rel={secondaryActionExternal ? 'noopener' : undefined}>{resolvedLabel}</a
					>
				</p>
			{:else}
				<p class="coil-map-title">{resolvedLabel}</p>
			{/if}
			{#if resolvedAddress}
				<p class="coil-map-address">{resolvedAddress}</p>
			{/if}
		</div>
		{#if directionsUrl}
			<Button href={directionsUrl} variant="outline" target="_blank" rel="noopener" class="w-full">
				Directions
			</Button>
		{/if}
	</div>
</div>

<style>
	.coil-map {
		overflow: hidden;
		border: 1px solid var(--rule);
		border-radius: 0.5rem;
		background: var(--card);
		isolation: isolate;
	}
	.coil-map-canvas {
		width: 100%;
		height: var(--coil-map-height, 220px);
		border-bottom: 1px solid var(--rule);
		background: var(--muted);
	}
	.coil-map-loading {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		color: var(--muted-foreground);
		font-size: 0.875rem;
	}
	.coil-map-meta {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
		padding: 1.25rem;
	}
	.coil-map-title {
		margin: 0;
		color: var(--navy);
		font-size: 1.0625rem;
		font-weight: 600;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}
	.coil-map-address {
		margin: 0.125rem 0 0;
		font-size: 1rem;
		line-height: 1.5;
	}

	/* Mapbox controls */
	:global(.coil-map .mapboxgl-ctrl-group) {
		overflow: hidden;
		border: 1px solid var(--rule);
		border-radius: 6px;
		box-shadow: none;
	}
	:global(.coil-map .mapboxgl-ctrl-attrib) {
		font-size: 11px;
	}

	:global(.coil-map-marker) {
		position: relative;
		width: 24px;
		height: 34px;
	}
	:global(.coil-map-marker-pin) {
		position: absolute;
		left: 50%;
		bottom: 4px;
		width: 20px;
		height: 20px;
		border: 2px solid var(--card);
		border-radius: 50% 50% 50% 0;
		background: var(--coil-marker-accent, var(--teal));
		transform: translate(-50%, 0) rotate(-45deg);
	}
	:global(.coil-map-marker-core) {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--card);
		transform: translate(-50%, -50%);
	}
</style>
