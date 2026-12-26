<?php
/**
 * Plugin Name:       Post Plus
 * Description:       在後台以雙欄介面快速瀏覽全站文章，直接顯示完整內文，並可編輯內文原始碼。
 * Version:           1.6.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       post-plus
 * Update URI:        false
 *
 * @package PostPlus
 */

defined( 'ABSPATH' ) || exit;

const POST_PLUS_VERSION = '1.6.0';
const POST_PLUS_SLUG    = 'post-plus';

/**
 * Registers the admin page.
 */
function post_plus_register_menu() {
	add_menu_page(
		'Post Plus',
		'Post Plus',
		'edit_posts',
		POST_PLUS_SLUG,
		'post_plus_render_page',
		'dashicons-book-alt',
		26
	);
}
add_action( 'admin_menu', 'post_plus_register_menu' );

/**
 * Outputs the mount point. The interface itself is built in JavaScript.
 */
function post_plus_render_page() {
	?>
	<h1 class="screen-reader-text">Post Plus</h1>
	<div id="post-plus" class="pr-app">
		<noscript>Post Plus 需要啟用 JavaScript。</noscript>
	</div>
	<?php
}

/**
 * Splits post types into those the REST API can list and those it cannot.
 *
 * Every built-in type other than posts and pages is an attachment or a
 * WordPress internal (blocks, templates, navigation, revisions and so on).
 *
 * @return array{supported: array, unsupported: array}
 */
function post_plus_get_types() {
	$supported   = array();
	$unsupported = array();

	foreach ( get_post_types( array(), 'objects' ) as $type ) {
		if ( $type->_builtin && ! in_array( $type->name, array( 'post', 'page' ), true ) ) {
			continue;
		}

		if ( ! $type->show_in_rest ) {
			$unsupported[] = array(
				'slug'   => $type->name,
				'label'  => $type->labels->name,
				'reason' => '未啟用 REST API',
			);
			continue;
		}

		if ( ! current_user_can( $type->cap->edit_posts ) ) {
			$unsupported[] = array(
				'slug'   => $type->name,
				'label'  => $type->labels->name,
				'reason' => '沒有權限',
			);
			continue;
		}

		$namespace = $type->rest_namespace ? $type->rest_namespace : 'wp/v2';
		$rest_base = $type->rest_base ? $type->rest_base : $type->name;

		$supported[] = array(
			'slug'      => $type->name,
			'label'     => $type->labels->name,
			'path'      => '/' . $namespace . '/' . $rest_base,
			'hasEditor' => post_type_supports( $type->name, 'editor' ),
			'viewable'  => is_post_type_viewable( $type ),
		);
	}

	return array(
		'supported'   => $supported,
		'unsupported' => $unsupported,
	);
}

/**
 * Returns the taxonomies offered as list filters.
 *
 * @return array
 */
function post_plus_get_taxonomies() {
	$taxonomies = array();

	foreach ( array( 'category' => '分類', 'post_tag' => '標籤' ) as $name => $label ) {
		$taxonomy = get_taxonomy( $name );
		if ( ! $taxonomy || ! $taxonomy->show_in_rest ) {
			continue;
		}

		$namespace = $taxonomy->rest_namespace ? $taxonomy->rest_namespace : 'wp/v2';
		$rest_base = $taxonomy->rest_base ? $taxonomy->rest_base : $name;

		$taxonomies[] = array(
			'name'  => $name,
			'label' => $label,
			'path'  => '/' . $namespace . '/' . $rest_base,
			// Posts expose their term IDs under the same name.
			'field' => $rest_base,
			'types' => array_values( $taxonomy->object_type ),
		);
	}

	return $taxonomies;
}

/**
 * Returns the stylesheets loaded inside the content iframe.
 *
 * @return string[]
 */
function post_plus_get_content_styles() {
	$urls = array();

	foreach ( array( 'style.min.css', 'theme.min.css' ) as $file ) {
		$relative = 'css/dist/block-library/' . $file;
		if ( file_exists( ABSPATH . WPINC . '/' . $relative ) ) {
			$urls[] = add_query_arg( 'ver', get_bloginfo( 'version' ), includes_url( $relative ) );
		}
	}

	$urls[] = add_query_arg( 'ver', POST_PLUS_VERSION, plugins_url( 'assets/content.css', __FILE__ ) );

	return $urls;
}

/**
 * Loads assets on this plugin's page only.
 *
 * @param string $hook_suffix Current admin page hook.
 */
function post_plus_enqueue_assets( $hook_suffix ) {
	if ( 'toplevel_page_' . POST_PLUS_SLUG !== $hook_suffix ) {
		return;
	}

	wp_enqueue_style(
		'post-plus',
		plugins_url( 'assets/style.css', __FILE__ ),
		array( 'dashicons' ),
		POST_PLUS_VERSION
	);

	$previous = 'wp-api-fetch';
	foreach ( array( 'utils', 'api', 'tree', 'editor', 'viewer', 'tabs', 'layout', 'drag', 'workspace', 'app' ) as $name ) {
		$handle = 'post-plus-' . $name;
		wp_enqueue_script(
			$handle,
			plugins_url( 'assets/' . $name . '.js', __FILE__ ),
			array( $previous ),
			POST_PLUS_VERSION,
			true
		);
		$previous = $handle;
	}

	$types    = post_plus_get_types();
	$statuses = array();
	foreach ( get_post_stati( array(), 'objects' ) as $status ) {
		$statuses[ $status->name ] = is_string( $status->label ) ? $status->label : $status->name;
	}

	$config = array(
		'types'            => $types['supported'],
		'unsupportedTypes' => $types['unsupported'],
		'taxonomies'       => post_plus_get_taxonomies(),
		'statusLabels'     => (object) $statuses,
		'homeUrl'          => home_url( '/' ),
		'editUrl'          => admin_url( 'post.php' ),
		'contentStyles'    => post_plus_get_content_styles(),
		// Color and font size presets, so classes such as has-*-color work.
		'contentCss'       => wp_get_global_stylesheet( array( 'variables', 'presets' ) ),
		'storageKey'       => sprintf( 'postPlus:%d:%d', get_current_blog_id(), get_current_user_id() ),
	);

	wp_add_inline_script(
		'post-plus-utils',
		'window.PostPlusConfig = ' . wp_json_encode( $config, JSON_HEX_TAG | JSON_HEX_AMP ) . ';',
		'before'
	);
}
add_action( 'admin_enqueue_scripts', 'post_plus_enqueue_assets' );
