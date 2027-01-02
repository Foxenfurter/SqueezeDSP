package Plugins::SqueezeDSP::Utils;
use strict;
use File::Spec::Functions qw(:ALL);
use File::Path;
use File::Copy;
use JSON::XS;
use Slim::Utils::Log;
use Slim::Utils::Prefs;
use Slim::Utils::Cache;
use Slim::Utils::Timers;
use Time::HiRes ();

use Slim::Player::Source;
use Slim::Player::Playlist;
use Slim::Player::ProtocolHandlers;
use Slim::Player::ReplayGain;
use Slim::Player::TranscodingHelper;
use Slim::Schema;
# Access Plugin's variables


my $log = $Plugins::SqueezeDSP::Plugin::log;
my $thisapp = $Plugins::SqueezeDSP::Plugin::thisapp;
my $pluginDataDir = $Plugins::SqueezeDSP::Plugin::pluginDataDir;
my $pluginSettingsDataDir = $Plugins::SqueezeDSP::Plugin::pluginSettingsDataDir;
my $pluginImpulsesDataDir = $Plugins::SqueezeDSP::Plugin::pluginImpulsesDataDir;
my $pluginMatrixDataDir = $Plugins::SqueezeDSP::Plugin::pluginMatrixDataDir;
my $pluginTempDataDir = $Plugins::SqueezeDSP::Plugin::pluginTempDataDir;
my $prefs = $Plugins::SqueezeDSP::Plugin::prefs;
my $cache = Slim::Utils::Cache->new();

sub keyval {
    my $k = shift;
    $k =~ s/^[\d]*\.//;
    return $k;
}

sub debug {
    my $txt = shift;
    $Plugins::SqueezeDSP::Plugin::log->info($thisapp . ": " . $txt . "\n");
}

# For a failure that the open page meets at every poll, such as a missing log: logged once while it lasts.
# debugOnce(key, text) logs it, debugOnce(key) says it has cleared.
my %loggedOnce;
sub debugOnce {
    my ($key, $txt) = @_;
    if (!defined $txt) {
        delete $loggedOnce{$key};
        return;
    }
    return if ($loggedOnce{$key} // '') eq $txt;
    $loggedOnce{$key} = $txt;
    debug($txt);
}

sub oops {
    my ($client, $desc, $message) = @_;
    $Plugins::SqueezeDSP::Plugin::log->warn("oops: " . $desc . ' - ' . $message);
    #$client->showBriefly({ line => [ $desc, $message ] }, 2);
    
}

sub fatal {
    my ($client, $desc, $message) = @_;
    $Plugins::SqueezeDSP::Plugin::log->error("fatal: " . $desc . ' - ' . $message);
    #$client->showBriefly({ line => [ $desc, $message ] }, 2);
    $Plugins::SqueezeDSP::Plugin::fatalError = $message;
}

sub newConfigPath {
    my @rootdirs = Slim::Utils::PluginManager->dirsFor($Plugins::SqueezeDSP::Plugin::thisapp, 'enabled');
    for my $d (@rootdirs) {
        if($d =~ m/$Plugins::SqueezeDSP::Plugin::thisapp/i) {
            my $cp = catdir($d, 'custom-convert.conf');
            debug("New CP:" . $cp);
            return $cp;
        }
    }
    fatal("can't find directory with custom-convert.conf");
    return;
}

sub getPrefFile {
    my $client = shift;
    my $settingsDir = $Plugins::SqueezeDSP::Plugin::pluginSettingsDataDir;
    my $file = catdir( $settingsDir, join('_', split(/:/, $client->id())) . ".settings.json");
    return $file;
}

sub setPref {
    my ($client, $prefName, $prefValue) = @_;
    my $file = getPrefFile($client);
    my $myConfig = LoadJSONFile($file);
    debug("setPref " . $prefName . "=" . $prefValue);
    $myConfig->{Client}->{$prefName} = $prefValue;
    SaveJSONFile($myConfig, $file);
}

sub getPref {
    my ($client, $prefName) = @_;
    my $file = getPrefFile($client);
    my $config = LoadJSONFile($file) // {};
    return $config->{Client}->{$prefName} // '';
}

sub delPref {
    my ($client, $prefName) = @_;
    $prefs->client($client)->remove($prefName) if $prefs->client($client)->exists($prefName);
}

# What the player is, see Output.pm, or undef. It is not part of a preset
sub getEnvironment {
    my $client = shift;
    my $environment = (LoadJSONFile(getPrefFile($client)) || {})->{Environment};
    return ref $environment eq 'HASH' ? $environment : undef;
}

#the existing config without the player's output settings
sub savePreset {
    my ($client, $myPresetFile) = @_;
    my $settings = LoadJSONFile(getPrefFile($client));
    delete $settings->{Environment} if $settings;
    my $fh;
    ($settings && open($fh, '>', $myPresetFile) && print($fh JSON::XS->new->utf8->pretty->encode($settings)) && close($fh)) or do {
        oops($client, undef, "Preferences could not be saved to $myPresetFile.");
        return 0;
    };
}

#write to JSON file
#amended so that it will only save to a selected preset file
#the client specific file should be dynamic and is now the source for this call.
sub savePrefs {
    my ($myinputData, $myoutputJSONfile) = @_;
    open my $fh, ">", $myoutputJSONfile;
    print $fh JSON::XS->new->utf8->pretty->encode($myinputData);
    close $fh;
    return;
}

sub LoadJSONFile {
    my $myinputJSONfile = shift;
    debug("SqueezeDSP Loading JSON File : " . $myinputJSONfile);
    my $txt;
    my $myoutputData;
    eval {
        local $/;
        open my $fh, "<", $myinputJSONfile or die $!;
        $txt = <$fh>;
    };
    if ($@) {
        debug("Error reading JSON file: $myinputJSONfile. $@");
        return undef;
    }
    eval {
        $myoutputData = decode_json($txt);
    };
    if ($@) {
        debug("Error decoding JSON: $myinputJSONfile. $@");
        return undef;
    }
    return ($myoutputData);
}

sub SaveJSONFile {
    my ($myinputData, $myoutputJSONfile) = @_;
    open my $fh, ">", $myoutputJSONfile;
    print $fh JSON::XS->new->utf8->pretty->encode($myinputData);
    close $fh;
    return;
}

# ReplayGain is handed to the engine on its command line as each stream starts, rather than the
# engine asking LMS for it. On Windows LMS can be blocked waiting for the engine's first output,
# so a query from the engine would time out and the track would get the fixed gain.

# Wraps LMS's tokenizeConvertCommand2, which builds the command for every transcoded stream. As each
# of our streams starts, calls the given subs in turn with the transcoder and the command. One that
# returns a command replaces it.
my $origTokenize;
sub installStreamStartHook {
    my @features = @_; # name => sub, ...
    return if $origTokenize;
    $origTokenize = Slim::Player::TranscodingHelper->can('tokenizeConvertCommand2');
    unless ($origTokenize) {
        $Plugins::SqueezeDSP::Plugin::log->error("tokenizeConvertCommand2 not found, ReplayGain will use the fixed gain and gapless playback may not be exact");
        return;
    }
    no strict 'refs';
    no warnings 'redefine';
    *{'Slim::Player::TranscodingHelper::tokenizeConvertCommand2'} = sub {
        my $transcoder = $_[0];
        my $command    = $origTokenize->(@_);
        return $command unless defined $command
            && index($transcoder->{command} // '', '[' . $Plugins::SqueezeDSP::Plugin::convolver . ']') >= 0;

        for (my $i = 0; $i < @features; $i += 2) {
            my ($name, $call) = @features[$i, $i + 1];
            # never let a problem here stop playback, the engine can do without any of them
            my $changed = eval { $call->($transcoder, $command) };
            $Plugins::SqueezeDSP::Plugin::log->warn("$name failed at stream start: $@") if $@;
            $command = $changed if defined $changed;
        }
        return $command;
    };
}

# Returns the command with --replaygain added for the engine, or undef to leave it as it is.
sub addReplayGain {
    my ($transcoder, $command) = @_;
    my $client = Slim::Player::Client::getClient($transcoder->{clientid}) or return;
    my $config = LoadJSONFile(getPrefFile($client)) or return;
    my $replayGain = $config->{Client}->{ReplayGain};
    return unless ref $replayGain eq 'HASH' && ($replayGain->{enabled} // '') =~ /^(?:1|true)$/i;

    my $song = $client->streamingSong() or return;
    my $gains = _trackGains($client, $song) or return;
    my $arg   = _replayGainArg($gains);
    debug("ReplayGain for " . $client->id() . ": $arg");

    # every engine rule sets --bitsout, 24 or 16
    $command =~ s/(\s--bitsout=\d+)(?=\s|$)/ --replaygain=$arg$1/ or return;

    # LMS is about to store its own gain on the song and send that to the player, which must not get ours as well.
    # So wait until it has
    Slim::Utils::Timers::setTimer(undef, Time::HiRes::time(), sub { _showGain($song, $replayGain, $gains) });
    return $command;
}

# Shows the gain the engine applies in Now Playing. LMS leaves it empty when its own ReplayGain is off, or at 0 for a
# streaming service whose plugin answers for it, such as Spotty and SpotOn
sub _showGain {
    my ($song, $settings, $gains) = @_;
    return if $song->replayGain();
    $song->replayGain(sprintf('%.2f', _pickGain($settings, $gains)) + 0);
}

# The gain in dB that the engine picks. Keep this the same as pickReplayGain in foxLyrionDSP
sub _pickGain {
    my ($settings, $gains) = @_;
    my $fixed = _gainNumber($settings->{fixed_gain}) // -6;
    return _gainNumber($settings->{spotify_gain}) // -4 if $gains->{spotify};

    my $mode = $settings->{mode} // '';
    my ($gain, $peak) = @$gains{qw(track_gain track_peak)};
    if ($mode ne '1') {
        if (defined $gains->{album_gain}) {
            ($gain, $peak) = ($gains->{album_gain}, $gains->{album_peak} // $peak) if $mode eq '2' || $gains->{album_match};
        } elsif ($gains->{album_match}) {
            return $fixed;
        }
    }
    return $fixed unless defined $gain;

    if (defined $peak && $peak > 0) {
        my $limit = -20 * log($peak) / log(10);
        $gain = $limit if $limit < $gain;
    }
    return $gain;
}

# The engine's --replaygain value: track gain, track peak, album gain, album peak, album match,
# with an empty field for none; or "spotify".
sub _replayGainArg {
    my $gains = shift;
    return 'spotify' if $gains->{spotify};
    return join(':', (map { $_ // '' } @$gains{qw(track_gain track_peak album_gain album_peak)}), $gains->{album_match});
}

# The song's gains and peaks as plain numbers, undef for none, and whether it plays in album order; or only spotify
sub _trackGains {
    my ($client, $song) = @_;
    my $track = $song->currentTrack() or return;
    my $url   = $track->url;
    return { spotify => 1 } if $url =~ m{^(?:spotify|spoton)://};    # Spotty, SpotOn

    my $data = _getTrackGainDataFromTrack($client, $track, $url);

    # True if the track before (-1) or after (+1) is its neighbour on the same album.
    # trackAlbumMatch() handles the edge cases (first/last track, repeat mode) itself.
    # Also reported for a remote album without an album gain (album_id is only set for remote
    # tracks): the engine then uses the fixed gain, so the album keeps its relative levels.
    my $albumMatch = 0;
    if (defined _gainNumber($data->{album_gain}) || defined $data->{album_id}) {
        $albumMatch = Slim::Player::ReplayGain->trackAlbumMatch($client, -1)
                   || Slim::Player::ReplayGain->trackAlbumMatch($client,  1);
    }

    return {
        album_match => $albumMatch ? 1 : 0,
        map { $_ => _gainNumber($data->{$_}) } qw(track_gain track_peak album_gain album_peak),
    };
}

# A gain or peak as a plain number, or undef. It comes from tags and online services and goes on a
# command line, so nothing else may get through.
sub _gainNumber {
    my $value = shift;
    return undef unless defined $value && !ref $value;
    return $value =~ /^\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)(?:\s*dB)?\s*$/i ? $1 : undef;
}

sub _getTrackGainDataFromTrack {
    my ($client, $track, $url) = @_;

    $url = $url->url() if ref $url;

    my %data = (url => $url);

    # A local file played from the Music Folder menu. LMS calls it remote and knows no album for it
    if ($url =~ /^tmp:/) {
        _getFileGainData(\%data, $url);

	} elsif ($track->remote) {
		my $handler = Slim::Player::ProtocolHandlers->handlerForURL($url);
		my $meta;

		# Always fetch metadata - needed for album ID regardless of whether
		# trackGain() succeeds
		if ($handler && $handler->can('getMetadataFor')) {
			$meta = $handler->getMetadataFor($client, $url);
		}

		if ($handler && $handler->can('trackGain')) {
			$data{track_gain} = $handler->trackGain($client, $url);
		}

		# Fall back to metadata for track gain/peak if not provided directly
		unless (defined $data{track_gain}) {
			$data{track_gain} = $meta->{replay_gain} if $meta;
			# Qobuz calls it replay_peak, TIDAL peak
			$data{track_peak} = $meta->{replay_peak} // $meta->{peak} if $meta;
		}

		my $albumId = $meta ? $meta->{albumId} : undef;
		debug("_getTrackGainDataFromTrack: albumId=" . ($albumId // 'undef') . " meta keys=" . ($meta ? join(',', keys %$meta) : 'no meta'));
		if ($albumId) {
			$data{album_id} = "qobuz:album:$albumId";

			my $album = Slim::Schema->single('Album', { extid => "qobuz:album:$albumId" });
			debug("schema lookup: " . ($album ? "found, gain=" . ($album->replay_gain() // 'undef') : "not found"));

			if ($album && defined $album->replay_gain()) {
				$data{album_gain} = $album->replay_gain();
				$data{album_peak} = $album->replay_peak();
			}
			# cache fallback - gain is min(track_gains), not a true album tag
			unless (defined $data{album_gain}) {
				eval {
					require Plugins::Qobuz::API::Common;
					my $qobuzCache = Plugins::Qobuz::API::Common->getCache();
					my $cached = $qobuzCache->get('album_with_tracks_' . $albumId)
							|| $qobuzCache->get('albumInfo_' . $albumId);
					if ($cached && ref $cached && defined $cached->{replay_gain}) {
						$data{album_gain} = $cached->{replay_gain};
						$data{album_peak} = $cached->{replay_peak};
					}
				};
				debug("Qobuz cache eval error: $@") if $@;
			}
		}

    } else {
        _getLibraryGainData(\%data, $track);
    }

    return \%data;
}

sub _getLibraryGainData {
    my ($data, $track) = @_;

    $data->{track_gain} = $track->replay_gain();
    $data->{track_peak} = $track->replay_peak();

    my $album = $track->album();
    if ($album && $album->can('replay_gain')) {
        $data->{album_gain} = $album->replay_gain();
        $data->{album_peak} = $album->replay_peak();
    }
}

# Gain for a tmp:// URL: from the library if the file is in it with gain, otherwise from its tags
sub _getFileGainData {
    my ($data, $url) = @_;
    (my $fileUrl = $url) =~ s/^tmp/file/;

    my $track = Slim::Schema->objectForUrl({ url => $fileUrl, checkMTime => 0 });
    _getLibraryGainData($data, $track) if $track;
    return if defined $data->{track_gain} || defined $data->{album_gain};

    my $tags = Slim::Formats->readTags($fileUrl) || {};
    $data->{$_} = $tags->{ 'REPLAYGAIN_' . uc $_ } for qw(track_gain track_peak album_gain album_peak);
}



1;