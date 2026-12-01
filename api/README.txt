Freefall Chess online server
============================

game.php runs online games. It needs nothing beyond PHP 7.4+ (Cloudways' default stack is fine).

* It creates api/data/ on first use. The PHP user must be able to write to api/
  (on Cloudways the application user can; if it fails, create api/data and set it to 775).
* Each game is a small file in api/data/. They delete themselves after 7 days without activity.
* Players wait for moves with long-polling: a request is held open for up to 20 seconds.
  Each waiting player uses one PHP-FPM worker while they wait, so a server with
  pm.max_children = 20 handles about 10 games at once. Raise it in Cloudways
  (Application Settings > PHP-FPM) if many people play at the same time.
* Cloudflare: no special setup. PHP responses are not cached, and 20 seconds is well
  under Cloudflare's 100-second limit.
