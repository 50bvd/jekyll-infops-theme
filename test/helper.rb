# frozen_string_literal: true

require "minitest/autorun"
require "jekyll"
require "fileutils"
require "tmpdir"

ROOT = File.expand_path("..", __dir__)
Dir[File.join(ROOT, "_plugins", "*.rb")].sort.each { |file| require file }

# Builds a small site with the plugins of the theme, from a hash of files
module SiteHelper
  LAYOUTS = {
    "_layouts/post.html"     => '<article class="post-body">{{ content }}</article><nav>{{ page.toc_html }}</nav>' \
                                '<ol>{% for p in page.related %}<li>{{ p.title }}</li>{% endfor %}</ol>',
    "_layouts/category.html" => "<h1>{{ page.category }}</h1>"
  }.freeze

  def build(files, config = {})
    source = Dir.mktmpdir("infops")
    (@folders ||= []) << source
    LAYOUTS.merge(files).each do |path, text|
      file = File.join(source, path)
      FileUtils.mkdir_p(File.dirname(file))
      File.write(file, text)
    end
    defaults = { "source" => source, "destination" => File.join(source, "_site"), "quiet" => true,
                 "url" => "https://example.org", "title" => "Example", "plugins" => [], "disable_disk_cache" => true }
    Jekyll.logger.log_level = :error
    site = Jekyll::Site.new(Jekyll.configuration(defaults.merge(config)))
    site.process
    site
  end

  # A post, with a description and a tag unless told otherwise
  def post(body = "Text", **front)
    front = { layout: "post", title: "Title", description: "About", tags: ["one"] }.merge(front).compact
    "#{JSON.parse(front.to_json).to_yaml}---\n#{body}\n"
  end

  def output(site, path)
    File.read(File.join(site.dest, path), encoding: "UTF-8")
  end

  def teardown
    (@folders || []).each { |folder| FileUtils.remove_entry(folder) }
    super
  end
end
