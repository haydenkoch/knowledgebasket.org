<script lang="ts">
	const id = $props.id();
</script>

<svg width="100%" height="100%" aria-hidden="true">
	<defs>
		<pattern {id} x="0" y="0" width="20" height="20" patternUnits="userSpaceOnUse">
			<rect x="0" y="0" width="10" height="4" fill="white" />
			<rect x="10" y="10" width="10" height="4" fill="white" />
			<rect x="0" y="6" width="4" height="8" fill="white" opacity=".5" />
		</pattern>
	</defs>
	<rect width="200" height="400" fill={'url(#' + id + ')'} />
</svg>
