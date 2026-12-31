---
layout: default
title: Archives
permalink: /archives/
---

<div class="main-container">
  <div class="content">
    <header class="page-header">
      <h1>
        <i class="fas fa-archive" aria-hidden="true"></i> Archives
      </h1>
      <p>{{ site.posts | size }} articles published.</p>
    </header>

    {% assign postsByYear = site.posts | group_by_exp: "post", "post.date | date: '%Y'" %}

    {% for year in postsByYear %}
      <section class="archive-year reveal">
        <h2>{{ year.name }}</h2>
        <ul class="archive-list">
          {% for post in year.items %}
            <li class="archive-item">
              <span class="archive-date">{{ post.date | date: "%m-%d" }}</span>
              <a href="{{ post.url | relative_url }}">{{ post.title }}</a>
              {% if post.tags.size > 0 %}
                <span class="archive-tags">
                  {% for tag in post.tags limit:2 %}
                    <a href="{{ tag | slugify | prepend: '/tags/#' | relative_url }}" class="tag">{{ tag }}</a>
                  {% endfor %}
                </span>
              {% endif %}
            </li>
          {% endfor %}
        </ul>
      </section>
    {% endfor %}

  </div>

  {% include sidebar.html %}
</div>
