import home640 from './tunnel-view-5282-640.webp';
import home1280 from './tunnel-view-5282-1280.webp';
import events640 from './kiva-beach-sunset-9-640.webp';
import events1280 from './kiva-beach-sunset-9-1280.webp';
import funding640 from './mt-muir-from-trail-crest-6539-640.webp';
import funding1280 from './mt-muir-from-trail-crest-6539-1280.webp';
import jobs640 from './eastern-sierra-summer-2012-3123-edit-640.webp';
import jobs1280 from './eastern-sierra-summer-2012-3123-edit-1280.webp';
import redpages640 from './tahoe-summer-2013-8533-640.webp';
import redpages1280 from './tahoe-summer-2013-8533-1280.webp';
import toolbox640 from './volcanic-tablelands-spring-2014-1-640.webp';
import toolbox1280 from './volcanic-tablelands-spring-2014-1-1280.webp';

// Both CSS and the server-rendered PNG use the IFS palette from theme.css.
const lakebed = { shade: '#172647', tint: '#264fa7' };
export const heroes = {
	home: { small: home640, src: home1280, position: 61, ...lakebed },
	events: { small: events640, src: events1280, position: 34, ...lakebed },
	funding: { small: funding640, src: funding1280, position: 30, shade: '#762b0c', tint: '#ffefd3' },
	jobs: { small: jobs640, src: jobs1280, position: 49, shade: '#2b4336', tint: '#b9d6c2' },
	redpages: {
		small: redpages640,
		src: redpages1280,
		position: 45,
		shade: '#6f3133',
		tint: '#f9e7e8'
	},
	toolbox: {
		small: toolbox640,
		src: toolbox1280,
		position: 40,
		shade: lakebed.shade,
		tint: '#d8d8da'
	}
};
