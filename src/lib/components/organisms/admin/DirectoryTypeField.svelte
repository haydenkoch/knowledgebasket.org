<script lang="ts">
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { formatDisplayValue } from '$lib/utils/display';

	/** What kind of organization or venue this is: pick a suggestion or type another. */
	let { name, value }: { name: 'orgType' | 'venueType'; value?: string | null } = $props();
	const suggestions = $derived(
		name === 'orgType'
			? ['Nonprofit', 'Foundation', 'Tribal organization']
			: ['Theater', 'Park', 'Community center']
	);
	const saved = $derived(value ? formatDisplayValue(value) : '');
	let text = $derived(saved);
</script>

<div class="min-w-0 space-y-1">
	<Label for={name}>Type</Label>
	<Input
		id={name}
		list={name + '-choices'}
		bind:value={text}
		placeholder="Choose or type one"
		autocomplete="off"
	/>
</div>
<!-- Untouched, the stored value goes back exactly as it was. -->
<input type="hidden" {name} data-text={text} value={text === saved ? (value ?? '') : text} />
<datalist id={name + '-choices'}
	>{#each suggestions as suggestion}<option value={suggestion}></option>{/each}</datalist
>
